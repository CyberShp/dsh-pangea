# Linux tcpdump for direct cable verification

The two `tcpdump` files are stripped, static Linux ELF64 executables built from
[tcpdump 4.99.7](https://www.tcpdump.org/release/tcpdump-4.99.7.tar.gz) and
[libpcap 1.11.1](https://www.tcpdump.org/release/libpcap-1.11.1.tar.gz), with
musl from Zig 0.14.1. Both upstream source archives are unmodified. Source
SHA-256 digests were checked against the Homebrew formulae for
[tcpdump](https://formulae.brew.sh/formula/tcpdump) and
[libpcap](https://formulae.brew.sh/formula/libpcap). Each executable has its
own digest in [sha256.json](sha256.json). See [LICENSES.txt](LICENSES.txt)
for redistribution notices.

| Directory | Zig target | ELF machine |
| --- | --- | --- |
| `linux-x64` | `x86_64-linux-musl` | 62 |
| `linux-arm64` | `aarch64-linux-musl` | 183 |

## Rebuild

Run the following blocks in order in a fresh working directory, outside the
checkout. The reference build uses macOS arm64, Bash, GNU Make 3.81, Apple
flex 2.6.4, Bison 2.3, and the Zig 0.14.1 arm64 macOS wheel. These build
tools are only required to regenerate the executables. Changes to the build
host or parser generators can change the output hashes.

```bash
set -eu
curl -fsSLo zig.zip https://files.pythonhosted.org/packages/16/a8/6989b2d0f61f6b33ec7f711b48089fc9d1a53787ce657e81b0b941d22f59/ziglang-0.14.1-py3-none-macosx_12_0_arm64.whl
curl -fsSLO https://www.tcpdump.org/release/tcpdump-4.99.7.tar.gz
curl -fsSLO https://www.tcpdump.org/release/libpcap-1.11.1.tar.gz
shasum -a 256 -c - <<'HASHES'
eae7d46746b8e80a4d1a8369b09f7a6aace973ee39207b1b63cfb6bb086e84dc  zig.zip
7985b1d20ff82c1e384115038046e0b15034648c6f45c92e08601d4ee1b369ed  libpcap-1.11.1.tar.gz
8be364e28d3b745ef1459b385cd2f4bc0e1ebad7a5d2ebdf70071d6c9b5b9a54  tcpdump-4.99.7.tar.gz
HASHES
unzip -q zig.zip
chmod +x ziglang/zig
```

```bash
set -eu
build_target() (
    buildroot=$PWD
    export ZIG_GLOBAL_CACHE_DIR="$PWD/.zig-global-cache"
    export ZIG_LOCAL_CACHE_DIR="$PWD/.zig-cache"
    export PATH="$buildroot/ziglang:$PATH"
    export LC_ALL=C TZ=UTC SOURCE_DATE_EPOCH=1704067200 ZERO_AR_DATE=1
    export CC="zig cc -target $1-linux-musl -static"
    export AR='zig ar' RANLIB='zig ranlib' STRIP='zig objcopy --strip-all'
    export CFLAGS='-Os -ffunction-sections -fdata-sections -fno-ident -fno-stack-check'
    export LDFLAGS='-static -s -Wl,--gc-sections'
    export PKG_CONFIG=false
    mkdir "$1"
    cd "$1"
    tar xzf "$buildroot/libpcap-1.11.1.tar.gz"
    tar xzf "$buildroot/tcpdump-4.99.7.tar.gz"
    cd libpcap-1.11.1
    build=$(./config.guess)
    ./configure --host="$1-linux-musl" --build="$build" --disable-shared \
        --disable-usb --disable-netmap --disable-bluetooth --disable-dbus \
        --disable-rdma --without-libnl --without-dag --without-snf --with-pcap=linux
    make -j 4 libpcap.a
    cd ../tcpdump-4.99.7
    ./configure --host="$1-linux-musl" --build="$build" --without-smi \
        --without-sandbox-capsicum --without-crypto --without-cap-ng
    make -j 4 tcpdump
    file tcpdump
    shasum -a 256 tcpdump
)
build_target x86_64
build_target aarch64
```

Compare each output under `<architecture>/tcpdump-4.99.7/tcpdump` against
the corresponding entry in `sha256.json`. Before replacing a binary,
verify that ELF program headers contain neither PT_INTERP nor PT_DYNAMIC.
Check `--version` and exercise packet filtering on isolated Linux interfaces
on both architectures. Review and update the source and runtime notices
when upgrading any component. Do not fetch executables at runtime.
