import { describe, expect, it } from "vitest";

import { contarDiasUteis, hojeEmBrasilia, lerData, somarDiasUteis } from "../src/datas.js";

const feriados = new Map([
  ["2026-02-16", "Carnaval"],
  ["2026-02-17", "Carnaval"],
  ["2026-04-03", "Sexta-feira Santa"],
  ["2026-12-25", "Natal"],
  ["2027-01-01", "Confraternização mundial"],
]);

describe("lerData", () => {
  it("aceita os dois formatos e recusa data que não existe", () => {
    expect(lerData("2026-02-28")).toBe("2026-02-28");
    expect(lerData("28/02/2026")).toBe("2026-02-28");
    expect(lerData("31/02/2026")).toBeNull();
    expect(lerData("2026-2-1")).toBeNull();
  });
});

describe("hojeEmBrasilia", () => {
  it("usa o fuso de Brasília, não o UTC", () => {
    // 02:00 UTC de 2 de março = 23:00 de 1º de março em Brasília
    expect(hojeEmBrasilia(new Date("2026-03-02T02:00:00Z"))).toBe("2026-03-01");
  });
});

describe("contarDiasUteis", () => {
  it("desconta fim de semana e Carnaval; o início não conta e o fim conta", () => {
    const r = contarDiasUteis("2026-02-13", "2026-02-20", feriados);
    expect(r.dias_corridos).toBe(7);
    expect(r.dias_uteis).toBe(3);
    expect(r.feriados_em_dia_de_semana.map((f) => f.data)).toEqual(["2026-02-16", "2026-02-17"]);
  });

  it("dá zero para a mesma data", () => {
    expect(contarDiasUteis("2026-05-04", "2026-05-04", feriados).dias_uteis).toBe(0);
  });

  it("recusa fim antes do início", () => {
    expect(() => contarDiasUteis("2026-05-04", "2026-05-01", feriados)).toThrow(RangeError);
  });
});

describe("somarDiasUteis", () => {
  it("pula a Sexta-feira Santa e o fim de semana", () => {
    const r = somarDiasUteis("2026-04-02", 1, feriados);
    expect(r.data_final).toBe("2026-04-06");
    expect(r.dia_da_semana).toBe("segunda-feira");
  });

  it("atravessa a virada do ano pulando Natal e Ano-Novo", () => {
    const r = somarDiasUteis("2026-12-23", 10, feriados);
    expect(r.data_final).toBe("2027-01-08");
    expect(r.feriados_em_dia_de_semana.map((f) => f.nome)).toEqual(["Natal", "Confraternização mundial"]);
  });
});
