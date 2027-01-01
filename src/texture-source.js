// Blob-compatible slices let the ETC2 uploader request one mip at a time.
export async function openTexture(url, fetchImpl = fetch, signal) {
  let size, prefix, full, tag;
  async function read(start, end) {
    if (full) return full.slice(start, end);
    if (prefix && end <= prefix.byteLength) return prefix.slice(start, end);
    const headers = { Range: 'bytes=' + start + '-' + (end - 1) };
    if (tag) headers['If-Range'] = tag;
    const response = await fetchImpl(url, { headers, signal });
    const etag = response.headers.get('ETag');
    if (tag && etag !== tag) throw new Error('Texture changed while streaming');
    if (response.status === 200) {
      full = await response.arrayBuffer();
      if (size !== undefined && size !== full.byteLength)
        throw new Error('Texture size changed');
      size = full.byteLength;
      return full.slice(start, end);
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
      response.headers.get('Content-Range'),
    );
    if (response.status !== 206 || !match)
      throw new Error(
        'Expected HTTP range response with exposed Content-Range',
      );
    const total = Number(match[3]);
    if (
      !Number.isSafeInteger(total) ||
      (size !== undefined && size !== total) ||
      Number(match[1]) !== start ||
      Number(match[2]) !== Math.min(end, total) - 1
    )
      throw new Error('Invalid texture range');
    size = total;
    if (etag?.startsWith('"')) tag = etag;
    const data = await response.arrayBuffer();
    if (data.byteLength !== Math.min(end, size) - start)
      throw new Error('Truncated texture range');
    return data;
  }
  prefix = await read(0, 80 + 24 * 32);
  return {
    size,
    type: 'image/ktx2',
    slice(start, end) {
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        start >= size
      )
        throw new RangeError('Invalid texture slice');
      return { arrayBuffer: () => read(start, Math.min(end, size)) };
    },
  };
}
