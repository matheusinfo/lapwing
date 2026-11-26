import { defineMessages } from '../i18n';

const en = {
  updateAvailable: 'New version available',
  updateNow: 'Update',
  updateLater: 'Later',
  updating: 'Updating…',
};

export type PwaKey = keyof typeof en;

const ptBR: Record<PwaKey, string> = {
  updateAvailable: 'Nova versão disponível',
  updateNow: 'Atualizar',
  updateLater: 'Depois',
  updating: 'Atualizando…',
};

export const t = defineMessages({ en, 'pt-BR': ptBR });
