import { describe, expect, it } from "vitest";

import { calcularDigitos, validarCnpj } from "../src/cnpj.js";

describe("validarCnpj", () => {
  it("aceita o exemplo oficial de CNPJ alfanumérico do manual da Receita", () => {
    expect(calcularDigitos("12ABC34501DE")).toBe("35");
    expect(validarCnpj("12.ABC.345/01DE-35")).toEqual({
      valido: true,
      cnpj: "12ABC34501DE35",
      formatado: "12.ABC.345/01DE-35",
      tipo: "alfanumerico",
    });
  });

  it("aceita letras minúsculas e espaços", () => {
    expect(validarCnpj(" 12.abc.345/01de-35 ")).toMatchObject({ valido: true, cnpj: "12ABC34501DE35" });
  });

  it("continua validando CNPJ só com números", () => {
    expect(validarCnpj("33000167000101")).toMatchObject({
      valido: true,
      formatado: "33.000.167/0001-01",
      tipo: "numerico",
    });
  });

  it("recusa dígito verificador errado e diz qual seria o certo", () => {
    const r = validarCnpj("12ABC34501DE36");
    expect(r.valido).toBe(false);
    if (!r.valido) expect(r.motivo).toContain("terminaria em 35");
  });

  it("recusa letra nos dígitos verificadores", () => {
    expect(validarCnpj("12ABC34501DEA5").valido).toBe(false);
  });

  it("recusa tamanho errado e caracteres repetidos", () => {
    expect(validarCnpj("1234").valido).toBe(false);
    expect(validarCnpj("00000000000000").valido).toBe(false);
  });
});
