import { defineMessages } from '../../i18n';

const en = {
  title: 'Intervals.icu',
  intro:
    'Automatic sync from Intervals.icu (Huawei Health, Garmin, Coros, Polar…): new runs are fetched on the server and appear on every device.',
  stateConnectedAs: 'Connected as {name}',
  stateConnected: 'Connected to Intervals.icu',
  stateSyncing: 'Syncing with Intervals.icu…',
  stateError: 'Could not sync with Intervals.icu.',
  stateNotConfigured: 'Server running, but INTERVALS_KEY is not set.',
  stateAuth: 'Your session has expired. Reload the page to sign in again.',
  autoEvery: 'Automatic every {minutes} min',
  manualOnly: 'Manual sync only',
  lastSync: 'Last sync: {date}',
  never: 'Not synced yet',
  range: 'Period',
  range30: 'Last 30 days',
  range365: 'Last 12 months',
  rangeAll: 'All history',
  syncNow: 'Sync now',
  reload: 'Reload',
  imported: '{count} imported',
  duplicates: '{count} already in app',
  skipped: '{count} without GPS',
  ignored: '{count} other sports',
  failed: '{count} failed',
  toastImported: '{count} runs imported from Intervals.icu.',
  toastImportedOne: '1 run imported from Intervals.icu.',
  toastNone: 'No new runs on Intervals.icu.',
};

type Key = keyof typeof en;
export type IntervalsKey = Key;

export const ti = defineMessages<Key>({
  en,
  'pt-BR': {
    title: 'Intervals.icu',
    intro:
      'Sincronização automática do Intervals.icu (Huawei Health, Garmin, Coros, Polar…): corridas novas são buscadas no servidor e aparecem em todos os aparelhos.',
    stateConnectedAs: 'Conectado como {name}',
    stateConnected: 'Conectado ao Intervals.icu',
    stateSyncing: 'Sincronizando com o Intervals.icu…',
    stateError: 'Não foi possível sincronizar com o Intervals.icu.',
    stateNotConfigured: 'Servidor ativo, mas sem a chave INTERVALS_KEY.',
    stateAuth: 'Sua sessão expirou. Recarregue a página para entrar de novo.',
    autoEvery: 'Automático a cada {minutes} min',
    manualOnly: 'Apenas manual',
    lastSync: 'Última sincronização: {date}',
    never: 'Ainda não sincronizado',
    range: 'Período',
    range30: 'Últimos 30 dias',
    range365: 'Últimos 12 meses',
    rangeAll: 'Todo o histórico',
    syncNow: 'Sincronizar agora',
    reload: 'Recarregar',
    imported: '{count} importadas',
    duplicates: '{count} já no app',
    skipped: '{count} sem GPS',
    ignored: '{count} outros esportes',
    failed: '{count} com falha',
    toastImported: '{count} corridas importadas do Intervals.icu.',
    toastImportedOne: '1 corrida importada do Intervals.icu.',
    toastNone: 'Nenhuma corrida nova no Intervals.icu.',
  },
});
