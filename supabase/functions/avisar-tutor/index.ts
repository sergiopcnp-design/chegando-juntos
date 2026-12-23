// Envia as notificações da tutoria (Web Push): avisos ao tutor e resumo semanal aos gestores.
// GET  -> devolve a chave pública, que o app usa para inscrever o aparelho.
// POST -> { aviso_id } ou { resumo_id }: chamado pelo banco quando um deles é criado.
// Publicar com "verify JWT" desligado: o banco chama sem login. Cada um só é enviado uma vez,
// e quem chama precisa saber o id dele, que não aparece fora do banco.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (dados: unknown, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Só os serviços de notificação dos navegadores
const SERVICOS = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

// A notificação aparece na tela bloqueada: não levar nome do aluno nem detalhe da ocorrência.
const MENSAGENS: Record<string, { corpo: string; destino: string }> = {
  registrada: { corpo: 'Há uma nova ocorrência de um tutorado seu.', destino: '#avisos' },
  encaminhada: { corpo: 'A gestão encaminhou uma ocorrência de um tutorado seu.', destino: '#avisos' },
  atencao: { corpo: 'Pediram a sua atenção para uma ocorrência de um tutorado seu.', destino: '#avisos' },
  resumo: { corpo: 'O resumo dos atendimentos de tutoria da semana passada está pronto.', destino: '#resumo-tutoria' },
};

async function chaves() {
  const ler = async () => {
    const { data, error } = await sb.from('config_push').select('chave_publica,chave_privada').eq('id', 1).single();
    if (error) throw error;
    return data;
  };
  const atual = await ler();
  if (atual.chave_publica) return atual;
  const nova = webpush.generateVAPIDKeys();
  // Se duas chamadas chegarem juntas, vale a primeira que gravar
  const { error } = await sb.from('config_push')
    .update({ chave_publica: nova.publicKey, chave_privada: nova.privateKey }).eq('id', 1).is('chave_publica', null);
  if (error) throw error;
  return await ler();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { chave_publica, chave_privada } = await chaves();
    if (req.method === 'GET') return json({ chave_publica });
    if (req.method !== 'POST') return json({ erro: 'Método não aceito' }, 405);

    const { aviso_id, resumo_id } = await req.json().catch(() => ({}));
    const id = aviso_id ?? resumo_id ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: 'Aviso inválido' }, 400);
    const { data: aviso, error } = await sb.from(aviso_id ? 'avisos_tutor' : 'resumos_tutoria')
      .update({ push_em: new Date().toISOString() }).eq('id', id).is('push_em', null).select('*').maybeSingle();
    if (error) throw error;
    if (!aviso) return json({ enviados: 0 });

    const { data: aparelhos, error: e2 } = await sb.from('inscricoes_push').select('*').eq('perfil_id', aviso.perfil_id);
    if (e2) throw e2;
    const texto = JSON.stringify(MENSAGENS[aviso.momento ?? 'resumo']);
    const envios = await Promise.allSettled(aparelhos.map(async (a) => {
      const servico = new URL(a.endpoint);
      if (servico.protocol !== 'https:' || !SERVICOS.test(servico.hostname)) throw new Error('Serviço desconhecido');
      const r = webpush.generateRequestDetails(
        { endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, texto,
        { TTL: 86400, urgency: 'high', vapidDetails: { subject: 'https://diariodagestao.app.br', publicKey: chave_publica, privateKey: chave_privada } });
      const resposta = await fetch(r.endpoint, { method: 'POST', headers: r.headers, body: r.body });
      // Aparelho que desinstalou o app ou retirou a permissão
      if (resposta.status === 404 || resposta.status === 410) await sb.from('inscricoes_push').delete().eq('endpoint', a.endpoint);
      if (!resposta.ok) throw new Error(`${servico.hostname} respondeu ${resposta.status}`);
    }));
    envios.forEach((e) => { if (e.status === 'rejected') console.error('Falha no envio:', String(e.reason)); });
    return json({ enviados: envios.filter((e) => e.status === 'fulfilled').length });
  } catch (e) {
    console.error(e);
    return json({ erro: 'Não foi possível enviar' }, 500);
  }
});
