const configuredApiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '')
const apiBase = configuredApiUrl
  ? `${configuredApiUrl}/api/v1`
  : '/api/v1'

export async function apiRequest(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })

  const result = await response.json()
  if (!response.ok || !result.success) {
    throw new Error(result.error?.message ?? 'The request could not be completed.')
  }
  return result.data
}
