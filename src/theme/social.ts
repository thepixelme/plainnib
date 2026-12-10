import { posix } from 'node:path';
import { CONFIG_FILE, type SiteConfig, type SiteUrls } from '../config.ts';
import type { Page } from '../content/load.ts';
import { esc } from '../util.ts';

/*
 * Social preview tags: what chat apps and social sites read to show a link to a page, from Open
 * Graph's and Twitter's tags. The picture is the page's `image`, or else the site's.
 */

/**
 * Returns what finds each page's preview picture: its own `image`, read from the page's folder, or
 * else the site's `image`, read from the content folder. A picture is a full `https://` address or
 * a file of the content folder, given as `urls.absolute` gives it. A file that isn't there is a
 * warning naming the page or the settings, and a page whose own picture is missing gets the site's.
 */
export function previewPictures(
  config: SiteConfig,
  urls: SiteUrls,
  assets: Set<string>,
  warn: (message: string) => void,
  assetPaths?: Map<string, string>,
): (page: Page) => string | undefined {
  const find = (value: string, fromFile: string): string | undefined => {
    // A full address stays as it is, tidied by the URL parser.
    if (/^https:\/\//i.test(value)) return new URL(value).href;
    let path = value;
    try {
      path = decodeURIComponent(value);
    } catch {
      // Look for it as written.
    }
    // A path starting with `/` is read from the content folder's top, as links are.
    path = path.replaceAll('\\', '/');
    const fromDir = path.startsWith('/') ? '' : posix.dirname(fromFile);
    const file = posix.normalize(posix.join(fromDir === '.' ? '' : fromDir, path.replace(/^\/+/, '')));
    if (assets.has(file)) return urls.absolute(assetPaths?.get(file) ?? file);
    warn(`${fromFile}: the image ${value} isn't a file in the content folder.`);
    return undefined;
  };
  const site = config.image ? find(config.image, CONFIG_FILE) : undefined;
  return (page) => (page.image ? find(page.image, page.file) : undefined) ?? site;
}

export interface SocialView {
  config: SiteConfig;
  urls: SiteUrls;
  page: Page;
  /** The page's title, without the site's. */
  title: string;
  /** The page's description, or else the site's; `''` for none. */
  description: string;
  /** The picture, from `previewPictures`. */
  image?: string;
  /** A picture plainnib draws comes with its size and a text for those who can't see it. */
  imageDetails?: PictureDetails;
}

/** A drawn picture's size, in pixels, and its alternative text. */
export interface PictureDetails {
  width: number;
  height: number;
  alt: string;
}

/**
 * The preview tags for a page's head. The address, site name, type, card and picture need full
 * addresses, so without `url` in the settings only the title and description are written.
 */
export function socialTags({ config, urls, page, title, description, image, imageDetails }: SocialView): string[] {
  const full = config.url !== undefined;
  const picture = full ? image : undefined;
  const og = (name: string, content: string) => `<meta property="og:${name}" content="${esc(content)}">`;
  const twitter = (name: string, content: string) => `<meta name="twitter:${name}" content="${esc(content)}">`;
  const tags = [
    og('title', title),
    description && og('description', description),
    // A page shown untranslated points at its original, as its canonical link does.
    full && og('url', urls.absolutePage(page.untranslated ? page.basePath : page.path)),
    full && og('site_name', config.title),
    full && og('type', 'website'),
    picture && og('image', picture),
    ...(picture && imageDetails
      ? [og('image:width', String(imageDetails.width)), og('image:height', String(imageDetails.height)), og('image:alt', imageDetails.alt)]
      : []),
    full && twitter('card', picture ? 'summary_large_image' : 'summary'),
    twitter('title', title),
    description && twitter('description', description),
    picture && twitter('image', picture),
    picture && imageDetails && twitter('image:alt', imageDetails.alt),
  ];
  return tags.filter((tag): tag is string => typeof tag === 'string' && tag !== '');
}
