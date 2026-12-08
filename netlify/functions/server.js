import app from '../../server.js';

export const handler = async (event) => {
  const res = await app.fetch(new Request('https://x' + event.path, {
    method: event.httpMethod,
    headers: event.headers,
    body: event.body
  }));
  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers),
    body: await res.text()
  };
};