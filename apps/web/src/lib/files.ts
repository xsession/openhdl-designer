/** Offers text as a file download. */
export function download(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lets the user choose files and returns their text. */
export function pickFiles(accept: string, multiple = true): Promise<Array<{ path: string; content: string }>> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = accept; input.multiple = multiple;
    input.onchange = async () => resolve(await Promise.all([...(input.files ?? [])].map(async (f) => ({ path: f.name, content: await f.text() }))));
    input.click();
  });
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const keywords: Record<string, RegExp> = {
  sv: /\b(module|endmodule|input|output|inout|logic|wire|reg|assign|always_ff|always_comb|always|begin|end|if|else|case|endcase|unique|default|posedge|negedge|parameter|localparam|typedef|enum|initial|or|and|not|for|generate|endgenerate|genvar|function|endfunction|int|integer|signed|package|endpackage|import)\b/g,
  vhdl: /\b(library|use|entity|architecture|is|of|begin|end|port|generic|map|signal|in|out|inout|process|if|then|else|elsif|case|when|others|downto|to|all|component|constant|type|std_logic|std_logic_vector|rising_edge|falling_edge)\b/gi,
  c: /(#\s*(?:define|ifndef|endif|include|ifdef)\b|\b(?:uint32_t|uint8_t|uint16_t|typedef|struct|volatile|const)\b)/g,
  tcl: /\b(set_location_assignment|set_instance_assignment|set_global_assignment|set_property|create_clock|get_ports|set_io|set_frequency|LOCATE|COMP|SITE|IOBUF|PORT|FREQUENCY|NET|LOC)\b/g,
  xml: /(&lt;\/?[A-Za-z:]+|\/?&gt;)/g,
};
export const languageOf = (file: string) => /\.(sv|v|svh|vh)$/.test(file) ? "sv" : /\.vhdl?$/.test(file) ? "vhdl" : /\.h$/.test(file) ? "c" : /\.xml$/.test(file) ? "xml" : /\.(qsf|sdc|xdc|pcf|lpf|ucf|cst|pdc)$/.test(file) ? "tcl" : "text";

/** Source text as HTML with comments, strings, numbers and keywords marked. */
export function highlight(text: string, language: string): string {
  let html = escape(text);
  const holes: string[] = [];
  const keep = (cls: string) => (match: string) => { holes.push(`<span class="tok-${cls}">${match}</span>`); return `\u0000${holes.length - 1}\u0000`; };
  if (language === "xml") html = html.replace(/&lt;!--[\s\S]*?--&gt;/g, keep("comment")).replace(/"[^"\n]*"/g, keep("string"));
  else if (language === "vhdl") html = html.replace(/--.*$/gm, keep("comment")).replace(/"[^"\n]*"/g, keep("string"));
  else if (language === "tcl") html = html.replace(/(^|\s)(#|\/\/).*$/gm, keep("comment")).replace(/"[^"\n]*"/g, keep("string"));
  else html = html.replace(/\/\/.*$/gm, keep("comment")).replace(/\/\*[\s\S]*?\*\//g, keep("comment")).replace(/"[^"\n]*"/g, keep("string"));
  if (language !== "xml" && language !== "text") html = html.replace(/\b(\d+'[sS]?[hdboHDBO][0-9a-fA-FxzXZ_?]+|0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b/g, '<span class="tok-number">$1</span>');
  const rx = keywords[language];
  if (rx) html = html.replace(rx, '<span class="tok-keyword">$&</span>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => holes[Number(i)]);
}
