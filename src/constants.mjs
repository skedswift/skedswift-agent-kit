export const PACKAGE_NAME = 'skedswift-agent-kit';
export const PACKAGE_VERSION = '0.1.0-draft.2';
export const DEFAULT_BASE_URL = 'https://skedswift.com';
export const USER_AGENT = `${PACKAGE_NAME}/${PACKAGE_VERSION}`;

export const SUPPORTED_PLATFORMS = Object.freeze(['instagram', 'tiktok', 'youtube']);

// Fit and discovery cover the full catalog. Local brief validation has three destinations.
export const FIT_PLATFORMS = Object.freeze([...SUPPORTED_PLATFORMS, 'linkedin', 'facebook']);

export const UNDER_CONSIDERATION = Object.freeze([
  'threads',
  'bluesky',
  'pinterest',
  'x',
  'reddit',
  'substack',
  'mastodon',
]);

export const FIT_UNSUPPORTED_SLUGS = Object.freeze([...UNDER_CONSIDERATION, 'other']);

export const CREATOR_TOOL_COUNT = 31;
export const DEMO_TOOL_COUNT = 9;
export const OPENAPI_OPERATION_COUNT = 61;

export const TIKTOK_NEEDS = Object.freeze([
  'inbox_draft',
  'private_direct',
  'public_direct',
  'public_auto_post',
]);

export const MODE_IDS = Object.freeze([
  'instagram.image',
  'instagram.reel',
  'instagram.carousel',
  'instagram.story',
  'tiktok.video.inbox',
  'tiktok.photo.inbox',
  'tiktok.video.direct',
  'tiktok.photo.direct',
  'youtube.short',
  'youtube.video',
  'linkedin.text',
  'linkedin.image',
  'linkedin.video',
  'facebook.reel',
  'facebook.image',
  'facebook.video',
  'facebook.text',
]);

export const MAX_FIT_BYTES = 4096;
export const MAX_BRIEF_BYTES = 32768;
export const MAX_BRIEF_ITEMS = 14;
export const MAX_BRIEF_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
