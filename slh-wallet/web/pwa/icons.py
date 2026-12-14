"""Draw opaque, antialiased RGB leaf icons for the PWA packer."""
import base64
import json
import struct
import zlib


def color(x, y):
    # Longitudinal and transverse coordinates along the diagonal leaf.
    t = (x - y + 0.42) / 0.98
    v = (x + y - 1) * 0.707107
    if 0 < t < 1 and v * v < 0.43 * t * (1 - t) ** 2:
        vein = v + 0.042 * t * (1 - t)
        if abs(vein) < 0.026 - 0.033 * t:
            return (8, 63, 50)
        return (160, 247, 149) if vein < 0 else (65, 211, 129)
    return (8, 63, 50)


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def png(size):
    raw = bytearray()
    offsets = (0.125, 0.375, 0.625, 0.875)
    for y in range(size):
        raw.append(0)  # PNG filter None
        for x in range(size):
            samples = [color((x + dx) / size, (y + dy) / size) for dy in offsets for dx in offsets]
            raw.extend((sum(channel) + 8) // 16 for channel in zip(*samples))
    header = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) +
            chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


if __name__ == '__main__':
    print(json.dumps({size: base64.b64encode(png(size)).decode('ascii') for size in (180, 192, 512)}))
