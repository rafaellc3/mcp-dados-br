/**
 * Validação de CNPJ numérico e alfanumérico.
 *
 * Desde julho de 2026 a Receita Federal emite CNPJ com letras nas 12 primeiras
 * posições; os dois dígitos verificadores continuam numéricos. O cálculo segue o
 * manual oficial ("Cálculo dos dígitos verificadores de CNPJ alfanumérico",
 * SERPRO/Receita Federal): cada caractere vale o código ASCII menos 48, pesos de
 * 2 a 9 da direita para a esquerda e módulo 11. Para CNPJ só com números, o
 * resultado é idêntico ao cálculo tradicional.
 */

const PESOS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const FORMATO = /^[0-9A-Z]{12}[0-9]{2}$/;

export type ResultadoValidacao =
  | {
      valido: true;
      cnpj: string;
      formatado: string;
      tipo: "numerico" | "alfanumerico";
    }
  | {
      valido: false;
      cnpj: string;
      motivo: string;
    };

/** Tira pontuação e espaços e passa letras para maiúsculas. */
export function limparCnpj(entrada: string): string {
  return entrada.toUpperCase().replace(/[.\-/\s]/g, "");
}

function digitoVerificador(base: string): number {
  const pesos = PESOS.slice(PESOS.length - base.length);
  let soma = 0;
  for (let i = 0; i < base.length; i++) {
    soma += (base.charCodeAt(i) - 48) * pesos[i]!;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** Calcula os dois dígitos verificadores a partir dos 12 primeiros caracteres. */
export function calcularDigitos(base12: string): string {
  const dv1 = digitoVerificador(base12);
  const dv2 = digitoVerificador(base12 + String(dv1));
  return `${dv1}${dv2}`;
}

export function formatarCnpj(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

export function validarCnpj(entrada: string): ResultadoValidacao {
  const cnpj = limparCnpj(entrada);

  if (cnpj.length !== 14) {
    return {
      valido: false,
      cnpj,
      motivo: `O CNPJ precisa ter 14 caracteres sem pontuação; veio com ${cnpj.length}.`,
    };
  }
  if (!FORMATO.test(cnpj)) {
    return {
      valido: false,
      cnpj,
      motivo:
        "Formato inválido: as 12 primeiras posições aceitam números e letras de A a Z, e as 2 últimas (dígitos verificadores) só números.",
    };
  }
  if (/^(.)\1{13}$/.test(cnpj)) {
    return { valido: false, cnpj, motivo: "CNPJ com todos os caracteres iguais não é válido." };
  }

  const esperado = calcularDigitos(cnpj.slice(0, 12));
  if (cnpj.slice(12) !== esperado) {
    return {
      valido: false,
      cnpj,
      motivo: `Dígitos verificadores não conferem: terminaria em ${esperado}, mas termina em ${cnpj.slice(12)}. Confira se algum caractere foi digitado errado.`,
    };
  }

  return {
    valido: true,
    cnpj,
    formatado: formatarCnpj(cnpj),
    tipo: /^\d+$/.test(cnpj) ? "numerico" : "alfanumerico",
  };
}
