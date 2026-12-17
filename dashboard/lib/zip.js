'use strict';
// 아주 작은 ZIP 읽기·쓰기. xlsx 는 XML 몇 장을 담은 zip 이라, 원본 서식을 그대로 두고
// 값만 바꿔 다시 묶으려면 이만큼이면 된다. (라이브러리를 하나 더 들이지 않는다)
//
// 지원하는 것만 다룬다: 저장(store) · 디플레이트(deflate), zip64 아님, 암호 없음.
// 우리가 만든 템플릿 하나만 읽고 쓰므로 이 범위를 벗어날 일이 없다.

const zlib = require('zlib');

// ---- CRC32 (zip 이 요구하는 무결성 값) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const LOCAL_SIG = 0x04034b50;
const CEN_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

// zip → [{ name, data }] (중앙 디렉터리를 따라 읽는다 — 목록이 정본이다)
function read(buf) {
  // 끝쪽에서 EOCD 를 되짚는다 (주석이 붙어 있을 수 있어 뒤에서부터 찾는다)
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 65558; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP 형식이 아닙니다 (EOCD 없음)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);

  const files = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== CEN_SIG) throw new Error('중앙 디렉터리가 깨졌습니다');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localAt = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);

    // 실제 바이트는 로컬 헤더 뒤에 있다. 로컬 헤더의 extra 길이는 중앙 것과 다를 수 있다.
    if (buf.readUInt32LE(localAt) !== LOCAL_SIG) throw new Error('로컬 헤더가 깨졌습니다');
    const lNameLen = buf.readUInt16LE(localAt + 26);
    const lExtraLen = buf.readUInt16LE(localAt + 28);
    const start = localAt + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    files.push({ name, data: method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw) });

    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// [{ name, data }] → zip 버퍼. 전부 deflate 로 넣는다(엑셀이 여는 데 문제 없다).
function write(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(20, 4);      // 필요한 최소 버전
    local.writeUInt16LE(0x800, 6);   // 파일명이 UTF-8 임을 알린다
    local.writeUInt16LE(8, 8);       // deflate
    local.writeUInt16LE(0, 10);      // 시각 — 0으로 고정해 같은 입력이면 같은 파일이 되게
    local.writeUInt16LE(0x21, 12);   // 날짜 1980-01-01 (zip 이 표현할 수 있는 최소값)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(CEN_SIG, 0);
    cen.writeUInt16LE(20, 4);        // 만든 버전
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);   // 이 파일의 로컬 헤더 위치
    central.push(cen, name);

    offset += local.length + name.length + comp.length;
  }

  const cenBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, cenBuf, eocd]);
}

module.exports = { read, write, crc32 };
