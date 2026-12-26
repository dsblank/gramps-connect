import { describe, expect, it } from "vitest";
import csvWords from "../../data/csvWords.json";
import { prepareCsv } from "../csvImport";

const csv = (content: BlobPart) => new File([content], "x.csv");
async function lines(file: File): Promise<string[]> {
  return new TextDecoder().decode(await file.arrayBuffer()).split("\r\n");
}

const DANISH =
  "Sted,Titel,Navn,Type,Breddegrad,Længdegrad,Kode,Indeholdt_i,Dato\r\n" +
  "[P1],,Danmark,Land,,,,,\r\n" +
  '[P2],"Aarhus, Danmark",Aarhus,Kommune,56.15,10.2,,[P1],\r\n';
const ENGLISH = [
  "Place,Title,Name,Type,Latitude,Longitude,Code,Enclosed_by,Date",
  "[P1],,Danmark,Country,,,,,",
  '[P2],"Aarhus, Danmark",Aarhus,Municipality,56.15,10.2,,[P1],',
  "",
];

describe("prepareCsv", () => {
  it("leaves a file the server can read alone", async () => {
    const file = csv(ENGLISH.join("\r\n"));
    expect(await prepareCsv(file, "en")).toBe(file);
    const danish = csv(DANISH);
    expect(await prepareCsv(danish, "da")).toBe(danish);
  });

  it("turns translated headers and place types into English", async () => {
    expect(await lines(await prepareCsv(csv(DANISH), "en"))).toEqual(ENGLISH);
    expect(await lines(await prepareCsv(csv("\ufeff" + DANISH), "en_GB"))).toEqual(ENGLISH);
  });

  it("reads semicolons, Excel's sep= line and Windows' older encoding", async () => {
    const text = "sep=;\r\nSted;Navn;Længdegrad\r\n[P1];Århus;10\r\n";
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    expect(await lines(await prepareCsv(csv(bytes), "en"))).toEqual([
      "Place,Name,Longitude",
      "[P1],Århus,10",
      "",
    ]);
  });

  it("translates every table, keeping columns that share a word apart", async () => {
    const file = csv(
      "Person,Efternavn,Fornavn,Tilnavn,Tilnavn,Køn\r\n[I1],Holm,Ida,Id,Didi,kvinde\r\n\r\n" +
        "Ægteskab,Mand,Hustru\r\n[F1],[I2],[I1]\r\n\r\nFamilie,Barn\r\n[F1],[I3]"
    );
    expect(await lines(await prepareCsv(file, "en"))).toEqual([
      "Person,Surname,Given,Call,Nickname,Gender", "[I1],Holm,Ida,Id,Didi,female", "",
      "Marriage,Husband,Wife", "[F1],[I2],[I1]", "",
      "Family,Child", "[F1],[I3]",
    ]);
  });

  it("writes genders in the server's language", async () => {
    const file = csv("Person,Surname,Gender\r\n[I1],Holm,female");
    expect((await lines(await prepareCsv(file, "da")))[1]).toBe("[I1],Holm,kvinde");
  });

  it("leaves a file it doesn't recognise alone", async () => {
    const file = csv("Navn,ID,Type\r\nDanmark,P1,Land");
    expect(await prepareCsv(file, "en")).toBe(file);
  });

  it("recognises the headers of every language", async () => {
    for (const [lang, words] of Object.entries(csvWords)) {
      for (const table of ["place", "person", "marriage"] as const) {
        const [header] = await lines(await prepareCsv(csv(words[table].join(",") + "\r\nx"), "en"));
        expect(header.replace("\ufeff", ""), `${lang} ${table}`).toBe(csvWords.en[table].join(","));
      }
    }
  });
});
