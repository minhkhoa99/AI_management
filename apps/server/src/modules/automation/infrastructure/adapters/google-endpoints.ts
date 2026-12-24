export const GOOGLE_ENDPOINTS = Symbol('GOOGLE_ENDPOINTS');

/** Fixed addresses of Google; only tests use others. */
export const googleEndpoints = {
  signIn: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  channels: 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
  upload: 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable',
};
export type GoogleEndpoints = typeof googleEndpoints;
