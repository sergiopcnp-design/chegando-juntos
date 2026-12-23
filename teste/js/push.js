// Notificações no celular: liga e desliga neste aparelho.
const registro = () => navigator.serviceWorker.ready;

export const temPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function chaveEmBytes(base64) {
  const b = atob(base64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64.length / 4) * 4, '='));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export async function pushLigado() {
  if (!temPush() || Notification.permission !== 'granted') return false;
  return !!(await (await registro()).pushManager.getSubscription());
}

// Precisa ser chamada a partir de um toque do usuário
export async function ligarPush(sb) {
  if (await Notification.requestPermission() !== 'granted') {
    throw new Error('As notificações estão bloqueadas. Libere nas configurações do navegador e tente de novo.');
  }
  const { data, error } = await sb.functions.invoke('avisar-tutor', { method: 'GET' });
  if (error) throw error;
  const reg = await registro();
  const inscricao = await reg.pushManager.getSubscription()
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveEmBytes(data.chave_publica) });
  await salvarPush(sb, inscricao);
}

async function salvarPush(sb, inscricao) {
  const { endpoint, keys } = inscricao.toJSON();
  const { error } = await sb.rpc('salvar_inscricao_push', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
  if (error) throw error;
}

export async function desligarPush(sb) {
  if (!temPush()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const inscricao = await reg?.pushManager.getSubscription();
  if (!inscricao) return;
  await sb.rpc('remover_inscricao_push', { p_endpoint: inscricao.endpoint });
  await inscricao.unsubscribe();
}
