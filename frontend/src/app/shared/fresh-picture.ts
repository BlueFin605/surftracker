const PICTURE = /\.(?:jpe?g|png|webp|gif)$/i;

/**
 * The address to open for a surfcam. Some send a picture that browsers may keep for days, so an address that goes straight to
 * a picture gets the time added, which makes the browser fetch it again. Any other address is left alone.
 */
export function freshPictureUrl(url: string, now = Date.now()): string {
  if (!URL.canParse(url)) return url;
  const { protocol, pathname } = new URL(url);
  if (protocol !== 'https:' || !PICTURE.test(pathname)) return url;
  const [address, ...fragment] = url.split('#');
  return [`${address}${address.includes('?') ? '&' : '?'}t=${now}`, ...fragment].join('#');
}
