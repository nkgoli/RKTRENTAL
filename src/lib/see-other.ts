/** Sends the browser on to a page after a form was sent, so that reloading it doesn't send it again. */
export const seeOther = (path: string): Response =>
  new Response(null, {
    status: 303,
    headers: { Location: path, 'Cache-Control': 'no-store' },
  });
