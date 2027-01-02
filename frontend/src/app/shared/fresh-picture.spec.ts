import { freshPictureUrl } from './fresh-picture';

describe('opening a surfcam picture', () => {
  it.each(['jpg', 'jpeg', 'png', 'webp', 'gif', 'JPG'])('adds the time to a .%s address, so a saved copy is not shown', (type) => {
    expect(freshPictureUrl(`https://example.com/cam.${type}`, 123)).toBe(`https://example.com/cam.${type}?t=123`);
  });

  it('keeps what the address already asks for', () => {
    expect(freshPictureUrl('https://example.com/cam.jpg?size=big%20one#top', 123)).toBe('https://example.com/cam.jpg?size=big%20one&t=123#top');
  });

  it.each(['https://example.com/cams', 'https://example.com/', 'https://example.com/view?file=cam.jpg', 'https://example.com/cam.jpg/live', 'javascript:alert(1)//a.jpg', 'not a link'])(
    'leaves %s alone',
    (url) => {
      expect(freshPictureUrl(url, 123)).toBe(url);
    },
  );
});
