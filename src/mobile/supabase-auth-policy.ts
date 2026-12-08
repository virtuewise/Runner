/** HTTP responses that prove a stored Supabase refresh token is unusable. */
export function shouldClearSupabaseRefreshToken(status: number): boolean {
  return status === 400 || status === 401 || status === 403;
}
