import type { Response } from 'express';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS } from './auth.constants.js';
import type { SignedIn } from './auth.service.js';

/** The body of `/auth/login`, `/auth/refresh` and `/auth/oidc/exchange`. */
export interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  /** Only for `client: "mobile"`. The web client gets it in the `area_refresh` cookie. */
  refreshToken?: string;
}

/** The body of a sign-in: the refresh token in it for mobile, in a cookie for web. */
export function answer(signedIn: SignedIn, response: Response): LoginResponse {
  const body = {
    accessToken: signedIn.accessToken,
    expiresIn: signedIn.expiresIn,
  };
  if (signedIn.client === 'mobile') {
    return { ...body, refreshToken: signedIn.refreshToken };
  }
  response.cookie(REFRESH_COOKIE, signedIn.refreshToken, {
    ...REFRESH_COOKIE_OPTIONS,
    expires: signedIn.refreshTokenExpiresAt,
  });
  return body;
}
