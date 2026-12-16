import {
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query'
import { Mutex } from 'async-mutex'

import type { RootState } from '@/app/store'
import { clearSession, sessionRefreshed } from '@/features/auth/authSlice'
import { readStoredRefreshToken } from '@/features/auth/tokenStorage'
import type { TokenPair } from '@/types/api'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_URL,
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.accessToken
    if (token) headers.set('Authorization', `Bearer ${token}`)
    return headers
  },
})

// Without this, several requests failing 401 at once would each start their own
// refresh. The first refresh rotates the token, so the rest would present a
// token that has just been revoked and log the user out mid-session.
const refreshMutex = new Mutex()

/**
 * Attaches the access token, and on a 401 tries exactly one refresh before
 * replaying the original request. A second 401 ends the session.
 */
const reauthQuery: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  await refreshMutex.waitForUnlock()
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status !== 401) return result

  const refreshToken = readStoredRefreshToken()
  if (!refreshToken) {
    api.dispatch(clearSession())
    return result
  }

  if (refreshMutex.isLocked()) {
    // Another request is already refreshing — wait for it, then retry once.
    await refreshMutex.waitForUnlock()
    return rawBaseQuery(args, api, extraOptions)
  }

  const release = await refreshMutex.acquire()
  try {
    const refreshResult = await rawBaseQuery(
      {
        url: '/auth/refresh',
        method: 'POST',
        body: { refresh_token: refreshToken },
      },
      api,
      extraOptions,
    )

    if (refreshResult.data) {
      api.dispatch(sessionRefreshed(refreshResult.data as TokenPair))
      result = await rawBaseQuery(args, api, extraOptions)
    } else if (isAuthRejection(refreshResult.error)) {
      // The server looked at the refresh token and refused it: truly signed out.
      api.dispatch(clearSession())
    }
    // Anything else (server asleep, no network) says nothing about the token,
    // so keep it — signing someone out because Render was booting is a bug.
  } finally {
    release()
  }

  return result
}

const isAuthRejection = (error: FetchBaseQueryError | undefined) =>
  error?.status === 400 || error?.status === 401 || error?.status === 403

/**
 * Errors that mean "the request never reached the app": the network failed, or
 * Render's gateway answered 502/503/504 while the sleeping free-plan server was
 * still booting. Waking takes up to a minute.
 */
export const isServerWaking = (error: FetchBaseQueryError | undefined) =>
  error?.status === 'FETCH_ERROR' ||
  error?.status === 502 ||
  error?.status === 503 ||
  error?.status === 504

// Roughly a minute of patience in total. Tests must fail fast, so they get none.
const WAKE_RETRY_DELAYS_MS = import.meta.env.MODE === 'test' ? [] : [2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Reads, and sign-in, are retried while the server wakes up. Other writes are not: a POST that
 * failed on the way might still have been processed, and repeating it could
 * double-charge or double-create.
 */
export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await reauthQuery(args, api, extraOptions)

  const method = typeof args === 'string' ? 'GET' : (args.method ?? 'GET').toUpperCase()
  const url = typeof args === 'string' ? args : args.url
  // Signing in is the one write that is safe to repeat: a retried login just
  // issues another session. Everything else (create, pay, delete) is never repeated.
  if (method !== 'GET' && url !== '/auth/login') return result

  for (const delay of WAKE_RETRY_DELAYS_MS) {
    if (!isServerWaking(result.error) || navigator.onLine === false) break
    await sleep(delay)
    result = await reauthQuery(args, api, extraOptions)
  }
  return result
}
