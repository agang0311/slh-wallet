"""Exercise GnuPG with an upstream public test vector. No signing or key generation."""
import base64
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path

from common import clean_env, digest, now, require
from verify import verify_signature

BASE = ('https://raw.githubusercontent.com/ProtonMail/gopenpgp/'
        'dcc4859aba4cd912c7562a534912fc8fc688e04b/crypto/testdata/signature/')
FPR = 'E8A5269B512A83504BFF14C1C90B672FE1186DE9'


def get(name):
    data = subprocess.check_output(['curl', '-q', '-fsS', '--max-time', '30', BASE + name])
    print(BASE + name, digest(data), flush=True)
    return data


if __name__ == '__main__':
    print(now(), flush=True)
    with TemporaryDirectory() as tmp:
        env = clean_env(Path(tmp) / 'home')
        print(subprocess.check_output(['gpg', '--no-options', '--version'], env=env,
                                      text=True).splitlines()[0], flush=True)
    key = get('publicKey1')
    pair = get('detachedSigSignedTwice')
    # crypto/signature_test.go signs "hello world" twice. Use the first existing
    # OpenPGP signature packet with publicKey1, preserving all its signed bytes.
    packets = base64.b64decode(b''.join(pair.splitlines()[2:-2]), validate=True)
    require(packets[:2] == packets[119:121] == b'\xc2\x75', 'unexpected signature packets')
    sig = (b'-----BEGIN PGP SIGNATURE-----\n\n' + base64.encodebytes(packets[:119]) +
           b'-----END PGP SIGNATURE-----\n')
    verify_signature(key, FPR, sig, b'hello world')
    print('PASS public test signature', flush=True)
    for label, fpr, data in [('tampered message', FPR, b'hello World'),
                             ('wrong signer', '1' * 40, b'hello world')]:
        try:
            verify_signature(key, fpr, sig, data)
        except (subprocess.CalledProcessError, ValueError):
            print('PASS rejected', label, flush=True)
        else:
            raise RuntimeError('accepted ' + label)
