package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/zalando/go-keyring"
)

const (
	keyringService = "koda"
	dekPrefix      = "koda-term:ws_dek:"
	cipherPrefix   = "koda-e2ee:v1:"
)

// GenerateDEK generates a random 32-byte AES-256 Data Encryption Key.
func GenerateDEK() ([]byte, error) {
	dek := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, dek); err != nil {
		return nil, fmt.Errorf("generate dek: %w", err)
	}
	return dek, nil
}

// EncryptWithDEK encrypts plaintext using AES-256-GCM and tags it with koda-e2ee:v1:.
// Empty strings are returned as-is.
func EncryptWithDEK(dek []byte, plaintext string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	if len(dek) != 32 {
		return "", errors.New("dek must be 32 bytes")
	}
	block, err := aes.NewCipher(dek)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return cipherPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptWithDEK decrypts a koda-e2ee:v1: payload using AES-256-GCM.
// Legacy plaintext strings without the prefix are returned unchanged.
func DecryptWithDEK(dek []byte, ciphertext string) (string, error) {
	if ciphertext == "" || !strings.HasPrefix(ciphertext, cipherPrefix) {
		return ciphertext, nil
	}
	if len(dek) != 32 {
		return "", errors.New("dek must be 32 bytes")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(ciphertext, cipherPrefix))
	if err != nil {
		return "", fmt.Errorf("decode ciphertext: %w", err)
	}
	block, err := aes.NewCipher(dek)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	nonce, data := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, data, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt payload: %w", err)
	}
	return string(plain), nil
}

// EncryptDEKWithPublicKey wraps a workspace DEK using RSA-OAEP (SHA-256).
func EncryptDEKWithPublicKey(dek []byte, pubKeyPEM string) (string, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(pubKeyPEM)))
	if block == nil {
		return "", errors.New("invalid public key PEM")
	}
	parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return "", fmt.Errorf("parse public key: %w", err)
	}
	rsaPub, ok := parsed.(*rsa.PublicKey)
	if !ok {
		return "", errors.New("public key is not RSA")
	}
	enc, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, rsaPub, dek, nil)
	if err != nil {
		return "", fmt.Errorf("encrypt dek: %w", err)
	}
	return base64.StdEncoding.EncodeToString(enc), nil
}

// DecryptDEKWithPrivateKey unwraps an RSA-OAEP (SHA-256) encrypted workspace DEK.
func DecryptDEKWithPrivateKey(dekEncryptedB64, privKeyPEM string) ([]byte, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(privKeyPEM)))
	if block == nil {
		return nil, errors.New("invalid private key PEM")
	}
	var rsaPriv *rsa.PrivateKey
	switch block.Type {
	case "RSA PRIVATE KEY":
		k, err := x509.ParsePKCS1PrivateKey(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("parse PKCS1 private key: %w", err)
		}
		rsaPriv = k
	case "PRIVATE KEY":
		parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("parse PKCS8 private key: %w", err)
		}
		k, ok := parsed.(*rsa.PrivateKey)
		if !ok {
			return nil, errors.New("private key is not RSA")
		}
		rsaPriv = k
	default:
		return nil, fmt.Errorf("unsupported private key type: %s", block.Type)
	}
	enc, err := base64.StdEncoding.DecodeString(strings.TrimSpace(dekEncryptedB64))
	if err != nil {
		return nil, fmt.Errorf("decode encrypted dek: %w", err)
	}
	return rsa.DecryptOAEP(sha256.New(), rand.Reader, rsaPriv, enc, nil)
}

// GenerateInviteKey creates a random invite key string for workspace invitations.
func GenerateInviteKey() (string, error) {
	b := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func fallbackDir() (string, error) {
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(cfgDir, "cloud.kodahq.term", "keys")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func keyFileName(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:16]) + ".json"
}

func secretSet(key, val string) error {
	if err := keyring.Set(keyringService, key, val); err == nil {
		return nil
	}
	dir, err := fallbackDir()
	if err != nil {
		return err
	}
	b, err := json.Marshal(map[string]string{"v": val})
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, keyFileName(key)), b, 0o600)
}

func secretGet(key string) (string, error) {
	if v, err := keyring.Get(keyringService, key); err == nil && v != "" {
		return v, nil
	}
	dir, err := fallbackDir()
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(filepath.Join(dir, keyFileName(key)))
	if err != nil {
		return "", err
	}
	var m map[string]string
	if err := json.Unmarshal(b, &m); err != nil {
		return "", err
	}
	if m["v"] == "" {
		return "", errors.New("empty secret")
	}
	return m["v"], nil
}

// GetLocalDEK loads the cached local DEK for a workspace, if any.
func GetLocalDEK(workspaceID string) ([]byte, error) {
	raw, err := secretGet(dekPrefix + workspaceID)
	if err != nil {
		return nil, err
	}
	dek, err := base64.StdEncoding.DecodeString(raw)
	if err != nil || len(dek) != 32 {
		return nil, errors.New("invalid stored workspace dek")
	}
	return dek, nil
}

// SetLocalDEK persists a workspace DEK in the OS keyring (with 0600 file fallback).
func SetLocalDEK(workspaceID string, dek []byte) error {
	if len(dek) != 32 {
		return errors.New("dek must be 32 bytes")
	}
	return secretSet(dekPrefix+workspaceID, base64.StdEncoding.EncodeToString(dek))
}

// GetOrCreateLocalDEK returns the existing workspace DEK or creates a new one.
func GetOrCreateLocalDEK(workspaceID string) ([]byte, error) {
	if dek, err := GetLocalDEK(workspaceID); err == nil {
		return dek, nil
	}
	dek, err := GenerateDEK()
	if err != nil {
		return nil, err
	}
	if err := SetLocalDEK(workspaceID, dek); err != nil {
		return nil, err
	}
	return dek, nil
}

// GetOrCreateUserKeyPair reads the shared Koda RSA keypair from the OS keyring,
// generating a new RSA-2048 pair if none exists yet.
func GetOrCreateUserKeyPair(email string) (pubPEM, privPEM string, err error) {
	pubKeyName := email + ":public_key"
	privKeyName := email + ":private_key"
	pub, pErr := secretGet(pubKeyName)
	priv, prErr := secretGet(privKeyName)
	if pErr == nil && prErr == nil && pub != "" && priv != "" {
		return pub, priv, nil
	}
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", "", fmt.Errorf("generate rsa keypair: %w", err)
	}
	privBytes := x509.MarshalPKCS1PrivateKey(privKey)
	privBlock := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: privBytes})

	pubBytes, err := x509.MarshalPKIXPublicKey(&privKey.PublicKey)
	if err != nil {
		return "", "", fmt.Errorf("marshal public key: %w", err)
	}
	pubBlock := pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubBytes})

	pubStr := string(pubBlock)
	privStr := string(privBlock)
	_ = secretSet(pubKeyName, pubStr)
	_ = secretSet(privKeyName, privStr)
	return pubStr, privStr, nil
}

// GenerateRSAKeyPair generates a fresh ephemeral RSA-2048 keypair in PEM format.
func GenerateRSAKeyPair() (pubPEM, privPEM string, err error) {
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", "", fmt.Errorf("generate rsa keypair: %w", err)
	}
	privBytes := x509.MarshalPKCS1PrivateKey(privKey)
	privBlock := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: privBytes})

	pubBytes, err := x509.MarshalPKIXPublicKey(&privKey.PublicKey)
	if err != nil {
		return "", "", fmt.Errorf("marshal public key: %w", err)
	}
	pubBlock := pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubBytes})
	return string(pubBlock), string(privBlock), nil
}

// ExtractPublicKeyFromPrivateKey derives the PKIX PEM public key from a PEM private key.
func ExtractPublicKeyFromPrivateKey(privPEM string) (string, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(privPEM)))
	if block == nil {
		return "", errors.New("invalid private key PEM")
	}
	var pub *rsa.PublicKey
	if k, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
		pub = &k.PublicKey
	} else if kAny, err2 := x509.ParsePKCS8PrivateKey(block.Bytes); err2 == nil {
		rk, ok := kAny.(*rsa.PrivateKey)
		if !ok {
			return "", errors.New("private key is not RSA")
		}
		pub = &rk.PublicKey
	} else {
		return "", fmt.Errorf("parse private key: %w", err)
	}
	pubBytes, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		return "", err
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubBytes})), nil
}

// SaveUserKeyPair persists the user's RSA keypair into the OS keyring (with file fallback).
func SaveUserKeyPair(email, pubPEM, privPEM string) error {
	if err := secretSet(email+":public_key", pubPEM); err != nil {
		return err
	}
	return secretSet(email+":private_key", privPEM)
}

type hybridPayload struct {
	K string `json:"k"` // RSA-OAEP encrypted AES-256 key (base64)
	D string `json:"d"` // AES-256-GCM encrypted payload (base64 of nonce+ciphertext)
}

// EncryptHybridPayload encrypts arbitrary-length plaintext for a recipient RSA public key
// using AES-256-GCM + RSA-OAEP (wire-compatible with koda-api and koda-db).
func EncryptHybridPayload(plaintext []byte, recipientPubKeyPEM string) (string, error) {
	aesKey, err := GenerateDEK()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, plaintext, nil)

	encKey, err := EncryptDEKWithPublicKey(aesKey, recipientPubKeyPEM)
	if err != nil {
		return "", err
	}
	rawJSON, err := json.Marshal(hybridPayload{
		K: encKey,
		D: base64.StdEncoding.EncodeToString(sealed),
	})
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(rawJSON), nil
}

// DecryptHybridPayload decrypts a payload produced by EncryptHybridPayload (from koda-api, koda-db, or koda-term).
func DecryptHybridPayload(payloadB64, recipientPrivKeyPEM string) ([]byte, error) {
	rawJSON, err := base64.StdEncoding.DecodeString(strings.TrimSpace(payloadB64))
	if err != nil {
		return nil, fmt.Errorf("decode hybrid payload: %w", err)
	}
	var p hybridPayload
	if err := json.Unmarshal(rawJSON, &p); err != nil {
		return nil, fmt.Errorf("invalid hybrid payload structure: %w", err)
	}
	aesKey, err := DecryptDEKWithPrivateKey(p.K, recipientPrivKeyPEM)
	if err != nil {
		return nil, err
	}
	encData, err := base64.StdEncoding.DecodeString(p.D)
	if err != nil {
		return nil, fmt.Errorf("decode encrypted data: %w", err)
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(encData) < gcm.NonceSize() {
		return nil, errors.New("ciphertext too short")
	}
	nonce, ct := encData[:gcm.NonceSize()], encData[gcm.NonceSize():]
	return gcm.Open(nil, nonce, ct, nil)
}
