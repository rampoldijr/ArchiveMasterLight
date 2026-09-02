const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { restoreFileTimestamps, timestampDifferenceMs } = require('../fileMetadata.cjs');

async function hash(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

describe('fileMetadata — archive timestamp preservation', () => {
  let root;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'archivemaster-metadata-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('preserves independent source timestamps without changing content or source metadata', async () => {
    const source = path.join(root, 'source.txt');
    const destination = path.join(root, 'destination.txt');
    await fs.writeFile(source, 'archive metadata fixture');
    const expected = {
      atime: new Date('2022-05-06T07:08:09.000Z'),
      mtime: new Date('2021-03-04T05:06:07.000Z'),
    };
    await fs.utimes(source, expected.atime, expected.mtime);
    const sourceBefore = await fs.stat(source);
    await fs.copyFile(source, destination);

    await restoreFileTimestamps(source, destination);

    const sourceAfter = await fs.stat(source);
    const destinationAfter = await fs.stat(destination);
    const difference = timestampDifferenceMs(sourceBefore, destinationAfter);
    expect(difference.atimeMs).toBeLessThan(1000);
    expect(difference.mtimeMs).toBeLessThan(1000);
    expect(difference.birthtimeMs).toBeLessThan(2000);
    expect(timestampDifferenceMs(sourceBefore, sourceAfter)).toEqual({ atimeMs: 0, mtimeMs: 0, birthtimeMs: 0 });
    expect(await hash(source)).toBe(await hash(destination));
  });

  it('preserves metadata independently for multiple files', async () => {
    const fixtures = [
      ['one.txt', '2020-01-02T03:04:05.000Z', 'one'],
      ['two.txt', '2023-06-07T08:09:10.000Z', 'two'],
    ];
    for (const [name, date, contents] of fixtures) {
      const source = path.join(root, name);
      const destination = path.join(root, `copy-${name}`);
      await fs.writeFile(source, contents);
      const timestamp = new Date(date);
      await fs.utimes(source, timestamp, timestamp);
      await fs.copyFile(source, destination);
      await restoreFileTimestamps(source, destination);
      const sourceStat = await fs.stat(source);
      const destinationStat = await fs.stat(destination);
      expect(timestampDifferenceMs(sourceStat, destinationStat).mtimeMs).toBeLessThan(1000);
      expect(await hash(source)).toBe(await hash(destination));
    }
  });
});