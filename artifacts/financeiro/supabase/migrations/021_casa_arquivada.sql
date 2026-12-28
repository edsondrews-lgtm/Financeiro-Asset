-- Arquivamento da casa (ex.: depois de vendida). Com a data preenchida ela sai
-- do Painel Geral e do patrimônio estimado, mas a tela e os aportes continuam
-- disponíveis para consulta. NULL = ativa.

ALTER TABLE casa ADD COLUMN IF NOT EXISTS arquivada_em DATE;
