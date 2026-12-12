import { unzipSync, strFromU8, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { cellText, filePath, toCsv } from "@/server/records-export/export";
import { zipStream } from "@/server/records-export/zip";

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("the export's ZIP", () => {
  it("holds every entry, byte for byte, text deflated and files as they are", async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 1, 2, 255]);
    const archive = await readAll(
      zipStream(
        [
          { path: "README.txt", content: strToU8("Records export\r\n".repeat(50)), compress: true },
          { path: "files/abc/Minutes – March.pdf", content: () => Promise.resolve(pdf) },
          { path: "empty.csv", content: new Uint8Array() },
        ],
        { modified: new Date("2026-12-10T15:00:00Z") },
      ),
    );

    const entries = unzipSync(archive);
    expect(Object.keys(entries)).toEqual(["README.txt", "files/abc/Minutes – March.pdf", "empty.csv"]);
    expect(strFromU8(entries["README.txt"]!)).toBe("Records export\r\n".repeat(50));
    expect(entries["files/abc/Minutes – March.pdf"]).toEqual(pdf);
    expect(entries["empty.csv"]).toEqual(new Uint8Array());
  });

  it("reads each file only when the reader reaches it", async () => {
    const read: string[] = [];
    const entry = (path: string) => ({
      path,
      content: () => {
        read.push(path);
        return Promise.resolve(strToU8(path));
      },
    });
    const reader = zipStream([entry("a"), entry("b"), entry("c")], { modified: new Date() }).getReader();

    await reader.read();
    expect(read.length).toBeLessThan(3);
    while (!(await reader.read()).done);
    expect(read).toEqual(["a", "b", "c"]);
  });

  it("fails the download when a file can't be read", async () => {
    const stream = zipStream(
      [{ path: "gone.pdf", content: () => Promise.reject(new Error("Stored file is missing from records.")) }],
      { modified: new Date() },
    );
    await expect(readAll(stream)).rejects.toThrow("Stored file is missing from records.");
  });
});

describe("the export's CSVs", () => {
  it("writes a header and one line per row, quoting where needed", () => {
    expect(
      toCsv(
        ["id", "title", "redaction_confirmed", "late", "detail", "left_out"],
        [
          { id: "1", title: 'Pool "repairs", phase 2', redaction_confirmed: ["social_security"], late: false, detail: { a: 1 } },
          { id: "2", title: "Line one\nline two", redaction_confirmed: null, late: true, detail: null, left_out: undefined },
        ],
      ),
    ).toBe(
      "id,title,redaction_confirmed,late,detail,left_out\r\n" +
        '1,"Pool ""repairs"", phase 2","[""social_security""]",false,"{""a"":1}",\r\n' +
        '2,"Line one\nline two",,true,,\r\n',
    );
  });

  it("puts a ' before every cell a spreadsheet would read as a formula, quoting it where it must", () => {
    const cells = ["=1+1", "+1 555 0100", "-5 Elm St", "@SUM(A1)", "\tTabbed", "\rReturn", "=HYPERLINK(\"x\"), now"];
    expect(toCsv(["=header"], cells.map((cell) => ({ "=header": cell })))).toBe(
      ["'=header", "'=1+1", "'+1 555 0100", "'-5 Elm St", "'@SUM(A1)", "'\tTabbed", "\"'\rReturn\"", `"'=HYPERLINK(""x""), now"`, ""].join("\r\n"),
    );
    // Only a cell that starts with one is guarded.
    expect(toCsv(["a"], [{ a: "1 + 1 = 2" }, { a: "it's" }])).toBe("a\r\n1 + 1 = 2\r\nit's\r\n");
  });

  it("writes only the header for an empty table", () => {
    expect(toCsv(["id", "name"], [])).toBe("id,name\r\n");
  });

  it("gives a cell's text", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(0)).toBe("0");
    expect(cellText("2026-12-10T15:00:00+00:00")).toBe("2026-12-10T15:00:00+00:00");
    expect(cellText(["a", "b"])).toBe('["a","b"]');
  });
});

describe("where a file sits in the export", () => {
  const id = "0b9f3f0e-6f1c-4a57-9a43-5c0d2b6a1e21";

  it("keeps its own name, in a folder named by its id", () => {
    expect(filePath({ id, contentType: "application/pdf", fileName: "Signed contract.pdf" })).toBe(
      `files/${id}/Signed contract.pdf`,
    );
  });

  it("makes a name from its type when it has none", () => {
    expect(filePath({ id, contentType: "image/jpeg", fileName: null })).toBe(`files/${id}/file.jpg`);
    expect(filePath({ id, contentType: "application/octet-stream", fileName: null })).toBe(`files/${id}/file.bin`);
  });

  it("never leaves its folder", () => {
    expect(filePath({ id, contentType: "application/pdf", fileName: "../../etc/passwd" })).toBe(
      `files/${id}/_.._etc_passwd`,
    );
    expect(filePath({ id, contentType: "application/pdf", fileName: ".." })).toBe(`files/${id}/file.pdf`);
    expect(filePath({ id, contentType: "application/pdf", fileName: 'a:b*c?"d<e>f|g' })).toBe(`files/${id}/a_b_c__d_e_f_g`);
  });
});
