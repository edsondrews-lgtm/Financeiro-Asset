-- Aplicações com vencimento (LCI, LCA etc.) dentro das Caixinhas. O valor e a
-- data da aplicação continuam em caixinhas_aportes, como qualquer aporte.
-- `vencimento` preenchido = é uma aplicação: para de render nessa data.

-- % do CDI que a aplicação paga (100 = 100% do CDI, que é o que as
-- caixinhas comuns já usavam).
ALTER TABLE caixinhas ADD COLUMN IF NOT EXISTS percentual_cdi NUMERIC(6,2) NOT NULL DEFAULT 100;

ALTER TABLE caixinhas ADD COLUMN IF NOT EXISTS vencimento DATE;
