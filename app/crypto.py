"""Encryption: one secret -> separate keys for the database, audio files and login cookie."""
import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from . import config


def derive(purpose: str) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"phonon-v1",
                info=purpose.encode()).derive(config.SECRET.encode())


def db_key_hex() -> str:
    return derive("sqlcipher").hex()


def cookie_key() -> bytes:
    return derive("cookie")


# Audio file format: 12-byte nonce + AES-256-GCM ciphertext (tag at the end).
def encrypt_audio(data: bytes) -> bytes:
    nonce = os.urandom(12)
    return nonce + AESGCM(derive("audio")).encrypt(nonce, data, b"phonon-audio")


def decrypt_audio(blob: bytes) -> bytes:
    return AESGCM(derive("audio")).decrypt(blob[:12], blob[12:], b"phonon-audio")
