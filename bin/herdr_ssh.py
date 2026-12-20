"""Herdr --via transport for a Unix host with Python 3 and SSH.

Use: hc machine add --name NAME --via "py -3 PATH_TO_THIS_FILE user@host"
hc appends the remote shell command. Only the return stream is compressed.
No helper file is installed on the server.
"""
import os
import shlex
import subprocess
import sys
import zlib

REMOTE = """
import os, subprocess, sys, zlib
with subprocess.Popen(['sh', '-c', sys.argv[1]], stdout=subprocess.PIPE) as child:
    compressor = zlib.compressobj(1)
    output = sys.stdout.buffer
    while True:
        chunk = os.read(child.stdout.fileno(), 65536)
        if not chunk:
            break
        output.write(compressor.compress(chunk) + compressor.flush(zlib.Z_SYNC_FLUSH))
        output.flush()
    output.write(compressor.flush())
    output.flush()
    sys.exit(child.wait())
"""


def connect(host, command):
    remote_cmd = 'python3 -c ' + shlex.quote(REMOTE) + ' ' + shlex.quote(command)
    args = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10',
            '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
            '--', host, remote_cmd]
    # Inherit stdin and stderr. Never route protocol bytes through a text stream.
    with subprocess.Popen(args, stdout=subprocess.PIPE) as ssh:
        decoder = zlib.decompressobj()
        try:
            while True:
                chunk = os.read(ssh.stdout.fileno(), 65536)
                if not chunk:
                    break
                sys.stdout.buffer.write(decoder.decompress(chunk))
                sys.stdout.buffer.flush()
        except (OSError, zlib.error):
            if ssh.poll() is None:
                ssh.terminate()
            raise
        rc = ssh.wait()
        if rc == 0 and (not decoder.eof or decoder.unused_data):
            raise OSError("Incomplete or unexpected data in the Herdr SSH stream")
        return rc


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1].startswith('-'):
        sys.exit("Expected an SSH destination and the shell command supplied by hc")
    sys.exit(connect(sys.argv[1], sys.argv[2]))
