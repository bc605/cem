import { shallowRef } from 'vue'
import { z } from 'zod'
import { apiBase, BackendHttpError, request } from './backend-core'

export const formalIdentity =
  import.meta.env.MODE === 'employee' || import.meta.env.PROD || import.meta.env.VITE_HR_AUTH_MODE === 'employee'
const session = z.object({
  id: z.string(),
  name: z.string(),
  leader: z.boolean(),
  scheduled: z.boolean().default(false),
  permissions: z.array(z.string())
})
export const signedIn = shallowRef<z.infer<typeof session>>()
// The prototype has its own sign-out button. Remember whether it also needs
// to end an employee session, including after the user reloads the page.
const localSessionKey = 'crm-backoffice-session'
export function hasLocalBackOfficeSession() {
  return !formalIdentity && localStorage.getItem(localSessionKey) === '1'
}
export const hasSessionPermission = (key: string) => !!signedIn.value?.permissions.includes(key)
export function may(permission: string) {
  return !formalIdentity || !!signedIn.value?.permissions.includes(permission)
}
export async function refreshSession() {
  try {
    signedIn.value = await request(session, '/api/v1/session', undefined, apiBase(true))
    if (!formalIdentity) localStorage.setItem(localSessionKey, '1')
  } catch (e) {
    signedIn.value = undefined
    if (!formalIdentity && e instanceof BackendHttpError && e.status === 401)
      localStorage.removeItem(localSessionKey)
    throw e
  }
}
export async function signIn(email: string, password: string) {
  await request(
    z.object({ ok: z.boolean() }),
    '/api/v1/session/login',
    {
      method: 'POST',
      body: JSON.stringify({ email, password })
    },
    apiBase(true)
  )
  await refreshSession()
}
export async function signOut() {
  try {
    await request(
      z.object({ ok: z.boolean() }),
      '/api/v1/session/logout',
      {
        method: 'POST',
        body: '{}'
      },
      apiBase(true)
    )
  } catch (e) {
    if (!(e instanceof BackendHttpError && e.status === 401)) throw e
  }
  signedIn.value = undefined
  if (!formalIdentity) localStorage.removeItem(localSessionKey)
}
export const fetchTeam = () =>
  request(z.array(z.object({ id: z.string(), name: z.string() })), '/api/v1/session/team')
export const fetchCandidates = () =>
  request(
    z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        starts: z.string(),
        ends: z.string().nullable()
      })
    ),
    '/api/v1/session/schedule-candidates'
  )
