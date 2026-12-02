import { createClient, SupabaseAuthAdapter } from '@neondatabase/neon-js';

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const dataApiUrl = import.meta.env.VITE_NEON_DATA_API_URL;

export const isSupabaseConfigured = Boolean(authUrl && dataApiUrl);
export const isNeonConfigured = isSupabaseConfigured;

const neonClient = isNeonConfigured
  ? createClient({
      auth: {
        url: authUrl,
        adapter: SupabaseAuthAdapter(),
      },
      dataApi: {
        url: dataApiUrl,
      },
    })
  : null;

// The Supabase-compatible adapter keeps existing auth and PostgREST queries
// working while the UI moves to Neon. Password resets use Better Auth's
// native API because updateUser({ password }) is not supported by the adapter.
const nativeAuthClient = isNeonConfigured
  ? createClient({ auth: { url: authUrl } })
  : null;

export const neonBetterAuth = nativeAuthClient?.auth || null;

// Neon Realtime requires PostgreSQL 18. This compatibility channel polls
// database-backed subscriptions until Neon Realtime is available on this DB.
function createPollingChannel(client, name) {
  const handlers = [];
  let timer = null;
  let closed = false;

  const notify = async () => {
    if (closed) return;
    for (const handler of handlers) {
      try {
        if (handler.type !== 'postgres_changes') continue;

        if (handler.config?.table === 'messages') {
          const match = String(handler.config?.filter || '').match(/^conversation_id=eq\.(.+)$/);
          if (!match) continue;
          const { data, error } = await client
            .from('messages')
            .select('*')
            .eq('conversation_id', match[1])
            .order('created_at', { ascending: false })
            .limit(50);
          if (error) continue;
          for (const row of [...(data || [])].reverse()) {
            handler.callback({ eventType: 'POLL', new: row, old: null });
          }
        } else {
          handler.callback({ eventType: 'POLL', new: null, old: null });
        }
      } catch (error) {
        console.warn('Neon polling subscription failed:', name, error);
      }
    }
  };

  const channel = {
    on(type, config, callback) {
      if (typeof callback === 'function') handlers.push({ type, config, callback });
      return channel;
    },
    subscribe(callback) {
      callback?.('SUBSCRIBED');
      if (handlers.some(handler => handler.type === 'postgres_changes')) {
        void notify();
        timer = window.setInterval(() => void notify(), 5000);
      }
      return channel;
    },
    async send() {
      // Presence and typing broadcasts are not available on this PostgreSQL 17 branch.
      return { status: 'ok' };
    },
    presenceState() {
      return {};
    },
    async track() {
      return { status: 'ok' };
    },
    async untrack() {
      return { status: 'ok' };
    },
    async unsubscribe() {
      closed = true;
      if (timer) window.clearInterval(timer);
      timer = null;
      return 'ok';
    },
    close() {
      closed = true;
      if (timer) window.clearInterval(timer);
      timer = null;
    },
  };

  return channel;
}

const legacyPublicStorageUrl = import.meta.env.VITE_SUPABASE_URL;
const publicStorageUrl = (bucket, path) => {
  if (!legacyPublicStorageUrl || !path) return null;
  const encodedPath = String(path).split('/').map(encodeURIComponent).join('/');
  return `${legacyPublicStorageUrl.replace(/\/$/, '')}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodedPath}`;
};

const storageUnavailable = {
  from(bucket) {
    return {
      async upload() {
        return {
          data: null,
          error: new Error('Neon Object Storage uploads are not connected to Chatter yet. Existing file records remain in the database.'),
        };
      },
      async createSignedUrl(path) {
        const canReadPublicLegacyBucket = bucket === 'profile-media' || bucket === 'custom-emojis';
        return {
          data: { signedUrl: canReadPublicLegacyBucket ? publicStorageUrl(bucket, path) : null },
          error: null,
        };
      },
      getPublicUrl(path) {
        return { data: { publicUrl: publicStorageUrl(bucket, path) } };
      },
      async remove() {
        return {
          data: null,
          error: new Error('Neon Object Storage deletion is not connected to Chatter yet.'),
        };
      },
    };
  },
};

const functionsUnavailable = {
  async invoke(name) {
    return {
      data: null,
      error: new Error(`The ${name} server function has not been migrated from Supabase to Neon yet.`),
    };
  },
};

// Keep the old import name so the rest of the app can migrate incrementally.
// Database reads/writes and auth are Neon-backed; storage/functions are
// explicitly unavailable rather than silently sent to the old Supabase DB.
export const supabase = neonClient
  ? new Proxy(neonClient, {
      get(target, property) {
        if (property === 'channel') return name => createPollingChannel(target, name);
        if (property === 'removeChannel') {
          return channel => {
            channel?.close?.();
            return Promise.resolve('ok');
          };
        }
        if (property === 'storage') return storageUnavailable;
        if (property === 'functions') return functionsUnavailable;
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    })
  : null;
