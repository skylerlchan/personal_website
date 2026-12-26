/**
 * A part of the page did not come. The bundler keeps that answer and never
 * asks again, and after a new version the file is gone for good. Only a new
 * page brings it, and that one opens at the stop we are at.
 */
export const renew = () =>
  fetch(location.pathname, { method: "HEAD", cache: "no-store" }).then(
    (r) => {
      if (r.status < 500) location.reload();
    },
    () => {}, // no line: the next tap asks again
  );
