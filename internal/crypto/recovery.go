package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	recoveryCodePrefix    = "KODA"
	recoveryCodeAlphabet  = "0123456789ABCDEFGHJKMNPQRSTVWXYZ" // Crockford Base32 (no I, L, O, U)
	privateKeyV3Prefix    = "v3:"
	privateKeySaltSize    = 16
	privateKeyPBKDF2Iters = 600000
	recoveryRawBytesCount = 16 // 128-bit entropy
)

func encodeCrockford5Bit(val byte) byte {
	return recoveryCodeAlphabet[val&0x1F]
}

func decodeCrockfordChar(ch byte) (byte, bool) {
	switch ch {
	case 'O', 'o':
		ch = '0'
	case 'I', 'i', 'L', 'l':
		ch = '1'
	}
	if ch >= 'a' && ch <= 'z' {
		ch = ch - 'a' + 'A'
	}
	idx := strings.IndexByte(recoveryCodeAlphabet, ch)
	if idx < 0 {
		return 0, false
	}
	return byte(idx), true
}

// GenerateRecoveryCode generates a 128-bit CSPRNG recovery code encoded in Crockford Base32 with a 10-bit SHA-256 checksum.
// Format: KODA-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX (compatible with koda-db).
func GenerateRecoveryCode() (string, error) {
	raw := make([]byte, recoveryRawBytesCount)
	if _, err := io.ReadFull(rand.Reader, raw); err != nil {
		return "", fmt.Errorf("generate recovery entropy: %w", err)
	}

	chars := make([]byte, 0, 28)
	var buffer uint32
	var bitsLeft uint
	for _, b := range raw {
		buffer = (buffer << 8) | uint32(b)
		bitsLeft += 8
		for bitsLeft >= 5 {
			bitsLeft -= 5
			chars = append(chars, encodeCrockford5Bit(byte((buffer>>bitsLeft)&0x1F)))
		}
	}
	if bitsLeft > 0 {
		chars = append(chars, encodeCrockford5Bit(byte((buffer<<(5-bitsLeft))&0x1F)))
	}

	sum := sha256.Sum256(raw)
	c1 := (sum[0] >> 3) & 0x1F
	c2 := ((sum[0] & 0x07) << 2) | ((sum[1] >> 6) & 0x03)
	chars = append(chars, encodeCrockford5Bit(c1), encodeCrockford5Bit(c2))

	groups := make([]string, 0, 8)
	groups = append(groups, recoveryCodePrefix)
	for i := 0; i < len(chars); i += 4 {
		groups = append(groups, string(chars[i:i+4]))
	}
	return strings.Join(groups, "-"), nil
}

// NormalizeRecoveryCode validates the Crockford Base32 format and 10-bit checksum, returning the canonical string.
func NormalizeRecoveryCode(code string) (string, error) {
	cleaned := strings.ToUpper(strings.TrimSpace(code))
	cleaned = strings.ReplaceAll(cleaned, "-", "")
	cleaned = strings.ReplaceAll(cleaned, " ", "")
	cleaned = strings.TrimPrefix(cleaned, recoveryCodePrefix)

	if len(cleaned) != 28 {
		return "", errors.New("invalid recovery code length")
	}

	vals := make([]byte, 28)
	for i := 0; i < 28; i++ {
		v, ok := decodeCrockfordChar(cleaned[i])
		if !ok {
			return "", fmt.Errorf("invalid character in recovery code at position %d", i+1)
		}
		vals[i] = v
	}

	raw := make([]byte, 0, recoveryRawBytesCount)
	var buffer uint32
	var bitsLeft uint
	for i := 0; i < 26; i++ {
		buffer = (buffer << 5) | uint32(vals[i])
		bitsLeft += 5
		if bitsLeft >= 8 {
			bitsLeft -= 8
			raw = append(raw, byte((buffer>>bitsLeft)&0xFF))
		}
	}
	if len(raw) != recoveryRawBytesCount {
		return "", errors.New("invalid recovery code encoding")
	}

	sum := sha256.Sum256(raw)
	expectedC1 := (sum[0] >> 3) & 0x1F
	expectedC2 := ((sum[0] & 0x07) << 2) | ((sum[1] >> 6) & 0x03)
	if vals[26] != expectedC1 || vals[27] != expectedC2 {
		return "", errors.New("recovery code checksum mismatch (please check for typos)")
	}

	canonical := make([]byte, 28)
	for i, v := range vals {
		canonical[i] = encodeCrockford5Bit(v)
	}
	return string(canonical), nil
}

// EncryptPrivateKeyWithRecoveryCode encrypts a PEM private key using the recovery code (koda-db compatible v3: format).
func EncryptPrivateKeyWithRecoveryCode(privateKeyPEM, recoveryCode string) (string, error) {
	normalized, err := NormalizeRecoveryCode(recoveryCode)
	if err != nil {
		return "", err
	}

	salt := make([]byte, privateKeySaltSize)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}

	key, err := pbkdf2.Key(sha256.New, normalized, salt, privateKeyPBKDF2Iters, 32)
	if err != nil {
		return "", fmt.Errorf("derive encryption key: %w", err)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return "", fmt.Errorf("create cipher: %w", err)
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("create gcm: %w", err)
	}

	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("generate nonce: %w", err)
	}

	ciphertext := gcm.Seal(nil, nonce, []byte(privateKeyPEM), nil)
	payload := make([]byte, 0, len(salt)+len(nonce)+len(ciphertext))
	payload = append(payload, salt...)
	payload = append(payload, nonce...)
	payload = append(payload, ciphertext...)
	return privateKeyV3Prefix + base64.StdEncoding.EncodeToString(payload), nil
}

func recoveryCodeKeyringKey(userEmail string) string {
	return "recovery_code:" + strings.ToLower(strings.TrimSpace(userEmail))
}

// SaveRecoveryCode saves the recovery code in the shared OS keyring (with 0600 file fallback).
func SaveRecoveryCode(userEmail, recoveryCode string) error {
	if strings.TrimSpace(userEmail) == "" || strings.TrimSpace(recoveryCode) == "" {
		return errors.New("email and recovery code are required")
	}
	return secretSet(recoveryCodeKeyringKey(userEmail), strings.TrimSpace(recoveryCode))
}

// GetRecoveryCode reads the recovery code from the shared OS keyring (or local fallback).
func GetRecoveryCode(userEmail string) (string, error) {
	if strings.TrimSpace(userEmail) == "" {
		return "", errors.New("email is required")
	}
	v, err := secretGet(recoveryCodeKeyringKey(userEmail))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(v), nil
}
