import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const authorization = request.headers.get('Authorization');
  if (!authorization) {
    return jsonResponse({ error: 'Authorization required' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration is incomplete' }, 500);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await callerClient.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: 'Invalid session' }, 401);
  }

  let pingId: string;
  try {
    const body: unknown = await request.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('ping_id' in body) ||
      typeof body.ping_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.ping_id)
    ) {
      return jsonResponse({ error: 'A valid ping_id is required' }, 400);
    }
    pingId = body.ping_id;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: ping, error: pingError } = await admin
    .from('pings')
    .select('id, sender_id, receiver_id')
    .eq('id', pingId)
    .single();

  if (pingError || !ping) {
    return jsonResponse({ error: 'Ping not found' }, 404);
  }
  if (ping.sender_id !== user.id) {
    return jsonResponse({ error: 'You cannot send a notification for this ping' }, 403);
  }

  const { data: token, error: tokenError } = await admin
    .from('push_tokens')
    .select('expo_push_token')
    .eq('user_id', ping.receiver_id)
    .maybeSingle();

  if (tokenError) {
    return jsonResponse({ error: 'Could not load recipient device' }, 500);
  }
  if (!token) {
    return jsonResponse({ accepted: false, reason: 'Recipient has not enabled notifications' });
  }

  const pushResponse = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      to: token.expo_push_token,
      title: 'Couple Ping',
      body: 'Your partner is thinking of you.',
      sound: 'default',
      data: { pingId: ping.id },
    }),
  });

  if (!pushResponse.ok) {
    return jsonResponse({ error: 'Expo push service rejected the request' }, 502);
  }

  const result: unknown = await pushResponse.json();
  if (
    typeof result !== 'object' ||
    result === null ||
    !('data' in result) ||
    typeof result.data !== 'object' ||
    result.data === null ||
    !('status' in result.data) ||
    result.data.status !== 'ok'
  ) {
    return jsonResponse({ error: 'Expo could not accept the push notification' }, 502);
  }

  return jsonResponse({ accepted: true });
});

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
