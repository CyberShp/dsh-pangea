"""Private host reader. Keep one locked file open from digest to last byte."""
import hashlib
import json
import os
import shutil
import stat
import sys


def locked_file(path):
    if os.name == 'nt':
        import _winapi
        import msvcrt

        # No sharing, even for reads. Never follow a replacement reparse point.
        handle = _winapi.CreateFile(path, _winapi.GENERIC_READ, 0, _winapi.NULL,
                                    _winapi.OPEN_EXISTING, 0x00200000, _winapi.NULL)
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    else:
        import fcntl

        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return os.fdopen(fd, 'rb')


def main():
    path, size, digest = json.loads(sys.stdin.buffer.readline())
    before = os.lstat(path)
    if (not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size != size
            or os.path.normcase(os.path.realpath(path)) != os.path.normcase(path)):
        return b'M'
    with locked_file(path) as file:
        info = os.fstat(file.fileno())
        if not os.path.samestat(before, info) or info.st_size != size or info.st_nlink != 1:
            return b'M'
        sha = hashlib.sha256()
        for block in iter(lambda: file.read(1024 * 1024), b''):
            sha.update(block)
        after = os.fstat(file.fileno())
        if (sha.hexdigest() != digest or after.st_size != size or after.st_nlink != 1
                or after.st_mtime_ns != info.st_mtime_ns or after.st_ctime_ns != info.st_ctime_ns):
            return b'M'
        file.seek(0)
        sys.stdout.buffer.write(b'V')
        sys.stdout.buffer.flush()
        try:
            if sys.stdin.buffer.read(1) != b'R':
                return b''
            # POSIX locks are advisory. Reject a non-cooperating writer or
            # path replacement between validation and the requested read.
            if os.name != 'nt' and (
                    not os.path.samestat(os.lstat(path), after)
                    or os.fstat(file.fileno()).st_ctime_ns != after.st_ctime_ns):
                sys.exit(1)
            shutil.copyfileobj(file, sys.stdout.buffer, 1024 * 1024)
            sys.stdout.buffer.flush()
            if os.fstat(file.fileno()).st_ctime_ns != after.st_ctime_ns:
                sys.exit(1)
        except OSError:
            # After V the output channel carries only file bytes.
            sys.exit(1)
        return b''


if __name__ == '__main__':
    try:
        result = main()
    except FileNotFoundError:
        result = b'M'
    except OSError:
        result = b'B'
    sys.stdout.buffer.write(result)
