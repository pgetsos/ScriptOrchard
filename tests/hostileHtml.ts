import { random } from "./random.ts";

/** HTML the editor never makes. */
export const hostile = [
  "<p onclick=x()>a</p>",
  "<p/onclick=x()>a</p>",
  '<p title="a>b" onclick="x()">a</p>',
  "<p a='\"' onclick=x() b='\"'>a</p>",
  "<script>x()</script>after",
  "<script>x()",
  "<style>p{color:red}</style>after",
  '<svg onload="x()"><p>a</p></svg>after',
  "<svg><style><img src=x onerror=x()></style></svg>",
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=x()&gt;">',
  '<iframe src="https://example.com"></iframe>after',
  '<iframe srcdoc="<script>x()</script>">',
  "<img src=x onerror=x()>",
  '<img src="https://example.com/seen.png">',
  "<img src=x onerror=x() ",
  '<a href="javascript:x()">a</a>',
  '<a href="&#106;avascript:x()">a</a>',
  '<a href=" java\nscript:x()">a</a>',
  '<a href="data:text/html,x">a</a>',
  '<a href=https://example.com"onclick=x()>a</a>',
  '<a href="https://example.com" class="overlay" style="position:fixed;inset:0">a</a>',
  '<form action="https://example.com"><input name="a"><button>a</button></form>',
  '<p style="background:url(https://example.com/x)">a</p>',
  '<p style="text-align: center; position: fixed">a</p>',
  '<p style="width: expression(x())">a</p>',
  '<meta http-equiv="refresh" content="0"><base href="https://example.com"><link rel="stylesheet" href="x">a',
  '<noscript><p title="</noscript><img src=x onerror=x()>"></noscript>',
  "<template><img src=x onerror=x()></template>",
  '<textarea><img title="</textarea><img src=x onerror=x()>"></textarea>',
  '<title><a title="</title><img src=x onerror=x()>"></title>',
  "<!--><img src=x onerror=x()>-->",
  "<!-- <p> --!><img src=x onerror=x()>",
  "<![CDATA[<img src=x onerror=x()>]]>",
  "<?x <img src=x onerror=x()>?>",
  "<p <img src=x onerror=x()>>a",
  "<x-a onclick=x()>a</x-a>",
  "</p onclick=x()>a",
  "<P ONCLICK=x()>a</P>",
  "a < b & c > d <3",
  "<p><plaintext>a<img src=x onerror=x()>",
  "<xmp><img src=x onerror=x()></xmp>",
  '<object data="x"><embed src="x">',
  "\0<p\0 onclick=x()>a",
  "<p\fonclick=x()>a</p>",
];

const pieces = [
  ..."<>\"'=/ &;!-\n".split(""),
  ..."<p <a <img <svg <math <style <script <table <td <del <title <!-- --> </ />".split(
    " ",
  ),
  ..."onclick=x() onerror=x() src=x href= https://e.x javascript:x() style= class= title=".split(
    " ",
  ),
  "text-align:center",
  "&lt;",
  "&#60;",
  "&quot;",
  "a",
  "p>",
  "</p>",
  "</svg>",
];
/** Tags that are cut up and put together at random, the same every time. */
export function* scrambled(count: number, seed = 1) {
  const r = random(seed);
  for (let i = 0; i < count; i++) {
    let html = "";
    for (let n = 1 + r.below(24); n; n--) html += r.pick(pieces);
    yield html;
  }
}
