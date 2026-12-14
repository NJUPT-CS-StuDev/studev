import { createRequestHandler } from './handler.mjs';
import { createCollectionsService } from './collections/index.mjs';

export function createPlatformHandler(options) {
  return createRequestHandler({ ...options, createCollectionsService });
}
