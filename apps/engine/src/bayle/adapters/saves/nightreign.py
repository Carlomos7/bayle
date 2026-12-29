"""Nightreign PC saves (.sl2/.co2): decrypt, verify, re-sign, and restore the regulation section.

Each BND4 section is AES-128-CBC with a 16-byte IV in front (the well-known FromSoft SL2 key, same as
DS2 / Elden Ring). After decrypt:

  [0:4]       size field (payload length + 16)
  [4:n-28]    payload  (MD5 of this range is the integrity check)
  [n-28:n-12] 16-byte MD5
  [n-12:n]    12 bytes of 0x0C

Entry 12 is the in-save regulation / param blob. It starts with ``RSLT``, not a copy of Game\\regulation.bin
(that file is a different encoding). me3's oversized-regulation hook still applies to Nightreign, so a
session can leave entry 12 unsigned or unreadable. Repair re-signs every section with its original IV, and
when entry 12 no longer looks like RSLT it copies the section from a healthy sibling (.bak / .sl2 / .co2)
if one exists. It never writes Game\\regulation.bin into the save.
"""

from __future__ import annotations

import hashlib
import struct

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from bayle.adapters.saves import container

# Well-known FromSoft SL2 AES-128 key (DS2 / Elden Ring / Nightreign saves).
KEY = bytes.fromhex("18F6326605BD178A5524523AC0A0C609")
IV_SIZE = 16
CHECKSUM_TAIL = 28  # MD5 (16) + 0x0C padding (12)
PAD12 = b"\x0c" * 12
REGULATION_INDEX = 12
RSLT = b"RSLT"
EXPECTED_SECTIONS = 14

# The player profiles, as offsets into a section's payload. Section 10 is the profile menu: an "in use" byte per
# slot, then one summary per slot. Sections 0-9 are the slots themselves.
PROFILE_SLOTS = 10
MENU_INDEX = 10
MENU_IN_USE = 0x1954
MENU_STRIDE = 0x290
NAME_BYTES = 0x22  # 16 UTF-16 characters and a terminator; then level (always 1) and seconds played
# A slot starts with its item table, whose entries vary in size by kind (the top bits of the handle).
ITEMS_AT = 0x10
ITEMS = 5120
ITEM_SIZE = {0x8: 88, 0x9: 16, 0xC: 80}  # weapon, armor, relic; anything else is a bare handle and id
RELIC = 0xC
NAME_AFTER_ITEMS = 0x94
SIGILS_FROM_NAME = -0x40
MURK_FROM_NAME = 0x34
INVENTORY_FROM_NAME = 0x5BC
INVENTORY = 3065
INVENTORY_ENTRY = 14


class NightreignSaveError(ValueError):
    """The file is not a Nightreign save we can decrypt or rewrite."""


def decrypt_entry(blob: bytes) -> tuple[bytes, bytes]:
    """(iv, decrypted) for one encrypted BND4 section."""
    if len(blob) < IV_SIZE + 32 or (len(blob) - IV_SIZE) % 16:
        raise NightreignSaveError("section is not a whole AES block")
    iv, payload = bytes(blob[:IV_SIZE]), blob[IV_SIZE:]
    dec = Cipher(algorithms.AES(KEY), modes.CBC(iv)).decryptor()
    return iv, dec.update(payload) + dec.finalize()


def encrypt_entry(iv: bytes, decrypted: bytes | bytearray) -> bytes:
    """Re-encrypt with the original IV so the BND4 section stays the same size."""
    if len(iv) != IV_SIZE:
        raise NightreignSaveError("IV must be 16 bytes")
    if len(decrypted) % 16:
        raise NightreignSaveError("plaintext is not a whole AES block")
    enc = Cipher(algorithms.AES(KEY), modes.CBC(bytes(iv))).encryptor()
    return bytes(iv) + enc.update(bytes(decrypted)) + enc.finalize()


def checksum_offset(dec: bytes | bytearray) -> int:
    if len(dec) < CHECKSUM_TAIL + 4:
        raise NightreignSaveError("section plaintext is too short")
    return len(dec) - CHECKSUM_TAIL


def payload_of(dec: bytes | bytearray) -> bytes:
    return bytes(dec[4 : checksum_offset(dec)])


def checksum_of(dec: bytes | bytearray) -> bytes:
    off = checksum_offset(dec)
    return hashlib.md5(bytes(dec[4:off])).digest()


def checksum_ok(dec: bytes | bytearray) -> bool:
    off = checksum_offset(dec)
    return bytes(dec[off : off + 16]) == checksum_of(dec)


def padding_ok(dec: bytes | bytearray) -> bool:
    return bytes(dec[len(dec) - 12 :]) == PAD12


def patch_checksum(dec: bytearray) -> None:
    """Write MD5(dec[4:n-28]) at n-28. Leaves the 0x0C padding alone."""
    off = checksum_offset(dec)
    dec[off : off + 16] = checksum_of(dec)
    if len(dec) - off >= CHECKSUM_TAIL:
        dec[off + 16 : off + CHECKSUM_TAIL] = PAD12


def wrap_plaintext(payload: bytes) -> bytes:
    """One decrypted section: size field + payload + MD5 + 0x0C padding, 16-byte aligned."""
    body = struct.pack("<I", len(payload) + 16) + payload
    pad = (-(len(body) + CHECKSUM_TAIL)) % 16
    body = body + (b"\0" * pad)
    dec = bytearray(body + bytes(CHECKSUM_TAIL))
    patch_checksum(dec)
    return bytes(dec)


def rslt_payload(dec: bytes | bytearray) -> bool:
    """True when entry 12 still looks like the in-save regulation blob (RSLT), checksum aside."""
    return padding_ok(dec) and payload_of(dec).startswith(RSLT)


def regulation_ok(dec: bytes | bytearray) -> bool:
    return checksum_ok(dec) and rslt_payload(dec)


def inspect(data: bytes, expected_sections: int | None = EXPECTED_SECTIONS) -> dict:
    """Checksum / padding / regulation status for every section. Does not write."""
    found = container.check(data, expected_sections)
    checksums, pads, errors = [], [], []
    decrypted: list[bytes | None] = []
    for i, sec in enumerate(found):
        blob = data[sec.offset : sec.offset + sec.size]
        try:
            _iv, dec = decrypt_entry(blob)
        except NightreignSaveError as e:
            checksums.append(False)
            pads.append(False)
            decrypted.append(None)
            errors.append(f"section {i}: {e}")
            continue
        checksums.append(checksum_ok(dec))
        pads.append(padding_ok(dec))
        decrypted.append(dec)
        if not checksums[-1] or not pads[-1]:
            errors.append(f"section {i}: checksum or padding mismatch")
    rslt = False
    if len(decrypted) > REGULATION_INDEX and decrypted[REGULATION_INDEX] is not None:
        rslt = rslt_payload(decrypted[REGULATION_INDEX])
    cs_ok = bool(checksums) and all(checksums) and all(pads)
    return {
        "sections": found,
        "checksum_ok": checksums,
        "padding_ok": pads,
        "rslt": rslt,
        "regulation_ok": rslt and (checksums[REGULATION_INDEX] if len(checksums) > REGULATION_INDEX else False),
        "healthy": cs_ok and rslt,
        "checksum_all_ok": cs_ok,
        "errors": errors,
    }


def _name_at(payload: bytes, at: int) -> str:
    return payload[at : at + NAME_BYTES].decode("utf-16-le", "replace").split("\0")[0]


def _slot_facts(payload: bytes, name: str) -> dict:
    """Murk and sigils held and relics owned. Empty when the slot is not laid out as known (its name is not where the
    item table ends): a game update may move things, and a wrong number is worse than none."""
    try:
        at = ITEMS_AT
        for _ in range(ITEMS):
            at += ITEM_SIZE.get(struct.unpack_from("<I", payload, at)[0] >> 28, 8)
        at += NAME_AFTER_ITEMS
        if _name_at(payload, at) != name:
            return {}
        handles = (
            struct.unpack_from("<I", payload, at + INVENTORY_FROM_NAME + i * INVENTORY_ENTRY)[0]
            for i in range(INVENTORY)
        )
        return {
            "murk": struct.unpack_from("<I", payload, at + MURK_FROM_NAME)[0],
            "sigils": struct.unpack_from("<I", payload, at + SIGILS_FROM_NAME)[0],
            "relics": sum(h >> 28 == RELIC for h in handles),
        }
    except struct.error:
        return {}


def profiles(data: bytes) -> list[dict]:
    """The player profiles in use: {slot (1-based), name, seconds}, and murk, sigils and relics when the
    slot reads. Raises NightreignSaveError or ContainerError for a save that does not decrypt."""
    found = container.check(data, EXPECTED_SECTIONS)

    def payload(i: int) -> bytes:
        return payload_of(decrypt_entry(data[found[i].offset : found[i].offset + found[i].size])[1])

    menu = payload(MENU_INDEX)
    first = MENU_IN_USE + PROFILE_SLOTS
    if len(menu) < first + PROFILE_SLOTS * MENU_STRIDE:
        return []
    out = []
    for i in range(PROFILE_SLOTS):
        if menu[MENU_IN_USE + i] != 1:
            continue
        at = first + i * MENU_STRIDE
        name = _name_at(menu, at)
        _level, seconds = struct.unpack_from("<II", menu, at + NAME_BYTES)
        out.append({"slot": i + 1, "name": name, "seconds": seconds, **_slot_facts(payload(i), name)})
    return out


def rewrite(data: bytes, *, restore_regulation: bytes | None = None) -> bytes:
    """Re-sign every section (original IVs). Optionally replace entry 12 from another encrypted section."""
    found = container.check(data, EXPECTED_SECTIONS)
    src_dec = None
    if restore_regulation is not None:
        _iv, src_dec = decrypt_entry(restore_regulation)
        if not regulation_ok(src_dec):
            raise NightreignSaveError("regulation source is not a signed RSLT section")
    out = bytearray(data)
    for i, sec in enumerate(found):
        blob = bytes(data[sec.offset : sec.offset + sec.size])
        iv, dec = decrypt_entry(blob)
        dec = bytearray(dec)
        if i == REGULATION_INDEX and src_dec is not None:
            if len(src_dec) != len(dec):
                raise NightreignSaveError(f"regulation section size mismatch ({len(src_dec)} vs {len(dec)})")
            dec[:] = src_dec
        patch_checksum(dec)
        new_blob = encrypt_entry(iv, dec)
        if len(new_blob) != sec.size:
            raise NightreignSaveError(f"section {i} changed size while re-encrypting")
        out[sec.offset : sec.offset + sec.size] = new_blob
    return bytes(out)


def pack_save(payloads: list[bytes], *, ivs: list[bytes] | None = None) -> bytes:
    """A whole Nightreign-shaped BND4 of encrypted sections (for tests)."""
    if len(payloads) != EXPECTED_SECTIONS:
        raise NightreignSaveError(f"Nightreign writes {EXPECTED_SECTIONS} sections, not {len(payloads)}")
    names = [f"USER_DATA{i:03d}" for i in range(EXPECTED_SECTIONS)]
    blobs = []
    for i, payload in enumerate(payloads):
        iv = ivs[i] if ivs else bytes([i, *range(1, 16)])
        blobs.append(encrypt_entry(iv, wrap_plaintext(payload)))
    table_end = 0x40 + 0x20 * EXPECTED_SECTIONS
    name_blob, name_offsets = b"", []
    for n in names:
        name_offsets.append(table_end + len(name_blob))
        name_blob += n.encode("utf-16-le") + b"\0\0"
    data_at = table_end + len(name_blob)
    head = bytearray(0x40)
    head[:4] = b"BND4"
    struct.pack_into("<i", head, 0x0C, EXPECTED_SECTIONS)
    struct.pack_into("<q", head, 0x20, 0x20)
    entries, data = b"", b""
    for blob, name_off in zip(blobs, name_offsets, strict=True):
        entries += struct.pack("<iiqII8x", 0x40, -1, len(blob), data_at + len(data), name_off)
        data += blob
    return bytes(head) + entries + name_blob + data
