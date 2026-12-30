import { del, get, head, list, put, BlobNotFoundError } from '@vercel/blob';

function credentials() {
  const storeId = process.env.BLOB_STORE_ID;
  const oidcToken = process.env.VERCEL_OIDC_TOKEN;
  if (storeId && oidcToken) return {storeId,oidcToken};
  if (process.env.BLOB_READ_WRITE_TOKEN) return {token:process.env.BLOB_READ_WRITE_TOKEN};
  throw new Error('Vercel Blob credentials are not configured.');
}

export function hasVercelBlobCredentials() {
  return Boolean((process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN) || process.env.BLOB_READ_WRITE_TOKEN);
}

export function createVercelBucket() {
  return {
    async get(pathname) {
      const result = await get(pathname,{...credentials(),access:'private'});
      if (!result || result.statusCode !== 200) return null;
      const response = new Response(result.stream);
      return {
        body: response.body,
        size: result.blob.size,
        arrayBuffer: () => response.arrayBuffer()
      };
    },
    async head(pathname) {
      try {
        return await head(pathname,credentials());
      } catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
    },
    async list({prefix,cursor,delimiter} = {}) {
      const result = await list({
        ...credentials(),
        prefix,
        cursor,
        mode:delimiter ? 'folded' : 'expanded'
      });
      return {
        objects:result.blobs.map(blob => ({key:blob.pathname,size:blob.size})),
        delimitedPrefixes:'folders' in result ? result.folders : [],
        truncated:result.hasMore,
        cursor:result.cursor
      };
    },
    async put(pathname,body,options = {}) {
      return put(pathname,body,{
        ...credentials(),
        access:'private',
        addRandomSuffix:false,
        allowOverwrite:false,
        contentType:options.httpMetadata?.contentType
      });
    },
    async delete(pathname) {
      return del(pathname,credentials());
    }
  };
}
