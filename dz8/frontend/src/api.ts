export type User = {
  id: string;
  name: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  phoneVerified: boolean;
};

type Session = { user: User; accessToken: string };
let accessToken = '';
let refreshing: Promise<User> | null = null;

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function send<T>(path: string, method: string, data?: Record<string, string>, access = ''): Promise<T> {
  const headers = new Headers();
  if (data) headers.set('Content-Type', 'application/json');
  if (access) headers.set('Authorization', 'Bearer ' + access);
  const response = await fetch('/api/' + path, {
    method, headers, body: data ? JSON.stringify(data) : undefined
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(result?.error || 'Сервер недоступен', response.status);
  return result;
}

function remember(session: Session) {
  accessToken = session.accessToken;
  return session.user;
}

export function refresh() {
  if (!refreshing) {
    refreshing = send<Session>('refresh', 'POST', {}).then(remember).catch(error => {
      if (error instanceof ApiError && error.status === 401) accessToken = '';
      throw error;
    }).finally(() => { refreshing = null; });
  }
  return refreshing;
}

export async function request(path: string, data?: Record<string, string>, method = data ? 'POST' : 'GET') {
  if (path === 'login' || path === 'register') return remember(await send<Session>(path, method, data));
  if (path === 'logout') {
    await send('logout', method, data);
    accessToken = '';
    return null;
  }

  const access = accessToken;
  const run = async () => {
    if (path === 'password') return remember(await send<Session>(path, method, data, accessToken));
    return send<User>(path, method, data, accessToken);
  };
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (access === accessToken || !accessToken) await refresh();
    return run();
  }
}
