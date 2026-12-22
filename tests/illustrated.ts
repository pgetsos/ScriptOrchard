import { newAct, newChapter, newScene, type Project } from "../shared/model.ts";
import { written } from "./manuscripts.ts";

/** A small house below a sun, 60 dots wide and 40 high, in each format. */
export const pictures = {
  // Half transparent.
  png: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAADwAAAAoEAYAAADyK0W8AAACtklEQVR42u2Zz0sUYRzGH9vwMLC6arDaHMLZJlyLOkiSE7oKHUKIyLpEHUIPJQTqQUplV9yyH2tQQT9Q8CaEBrIReJBA12jSLoVFJoOLJZO7ZKvswhyEhQ66lzpts86y8nz+gPf58n7mfb/v+05eY2N3dzA4OASyK9nDKaBgQsGEgklW2MspyCxly8KtuBeo6xKvag8B5Ujps3AR4NwvvE3cAaJhQ7H3Aupi5Lq0Bszc1QflDmDVZfgK+jJfTx5P0ebIL7E9TnYCLT/cH9RzgOe1uKZ9S3+c0Cm9SD4KDB9cOKG8BDY3ku22+9yisyfWYXuUvAEMtCmx8bH/F5vC80Zc1+aBgXYlNj4K5BdvfTgUnCVawu5Z9QLgPCTMJnozN66zQphL+ICWZfecep6Cre+xS4I/3gt4JsV17fPO5XgmxN/aV6Dsu3A77qVgy0gdnnIlj4LTRKksfRoutjCvovRJuISCLcMpCWrCb2GeyR5PwWkS/WnU2rsszFsyauwUbB3qp0irFLcwbz7SKm1QsGWkXp5yJc/0U2VDw/R0T4/1Ez01VV/f32997mq54S3wA6Gz+mX5HeB5Jf7SFjOfE2rUS+RKYFUyfAXNXMGWMywuHFeC5nvkPz132VDsXmD4wEK1Ms6HjqyxGUu22QaAzgeqo+kiEDqtF8uHTazYM/o+2Q10BlRH0yVgcz3ZbguYr5N/k8yK3hbx3PHlRS2AYHXYf2wCqLv5198kl/A+0QdEV4yT9h5A/Ri5JsWBmXv6kNyxvfU3A4ihDTWZq4+CM92jpa3ffqNjmrMqDoyOaX1VqVP3FQDAJPStKy4AoBxe7OC9mlv0LoeCKZhQMKFgQsGEgkna92BdX1kJBHKv8FytmyuYUDBJY4s2O8DIiMtVWMiJ5AomFEwomFAwoWAKJhRMKJhknz/2Xu1m9cYLiAAAAABJRU5ErkJggg==",
    "base64",
  ),
  jpeg: Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoADwDASIAAhEBAxEB/8QAGQABAAMBAQAAAAAAAAAAAAAAAAMEBQYC/8QAKhAAAQMBBgUEAwAAAAAAAAAAAAECAxEEBRIUY6IhMTJBURMzcaFykcH/xAAYAQADAQEAAAAAAAAAAAAAAAAAAgQFA//EACMRAAICAgECBwAAAAAAAAAAAAABAgMEERIFIRMUMTJhkcH/2gAMAwEAAhEDEQA/AKwANQzwAAAF+K6bXJHjwtZ4Ry0VSG7msdb4Uk6cX32+zqTK6jnTx5KEF69y3Fxo2pykcjNDJBIscrFa5PJGbl/tZ6MTl68VE+O/8MMsxL3fUptaZwvr8ObigZZYz2luK9U8kuXZGeuJb05qPLfx+nuL3WfkhomY1yNcjudFrQnz2luGxLIwi+TF6g+UlouoqoqKi0VOSmpFfczY8MkTXu7OrT9nPZ7S3DPaW46XeWuWrO/2R1zsr9rNO1WqW1S45VThwRE5IQFPPaW4Z7S3HWF1MEox7ISXKT2ymADNHAAAAAAAAAAP/9k=",
    "base64",
  ),
  // Taken with the camera on its side, which EXIF says.
  turned: Buffer.from(
    "/9j/4QAiRXhpZgAASUkqAAgAAAABABIBAwABAAAABgAAAAAAAAD/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAA8ACgDASIAAhEBAxEB/8QAGAABAQEBAQAAAAAAAAAAAAAAAAQFAwb/xAArEAACAQIEBAQHAAAAAAAAAAAAAQIDBAUREkMxUYHBFCFBUhMiYWORodH/xAAYAQADAQEAAAAAAAAAAAAAAAADBAUCAf/EACIRAAICAQMEAwAAAAAAAAAAAAABAgMEERITBRQxQSGx0f/aAAwDAQACEQMRAD8AmOio1XDWqc3D3KLyKcKt43F6o1EnGK1NP1PSpZLJcDub1Ht5qCWrB4+Lyx3N6HjSPENvr2N/G7eFG4hUgklUTzS5owMQ2+vYO7ldj8i9/ovODrm4v0RgAROm9a3Era4jVh55cVzRuRxi0dPU3NS9unz/AIedA/k4VWQ1Kfk1VkTqWkSq/u3eV9eWmKWUV9DJxDb69iwjxDb69jVsI10bY+EDcnKWrIwATjRsAAtAjh4unyl+Ce6qxradKa058TkHwZHlk2TW1lqWDUk2jmADJKNgAFoES+D+5+jjcUvgqPzatWfpkaBHiG317CV2PXGDaQ13lz+HL6IwAJAj/9k=",
    "base64",
  ),
  gif: Buffer.from(
    "R0lGODlhPAAoAPMAAC9dOos6K6GffbOmc9u3W/LBTlB9rEp6sGOEogAAAAAAAAAAAAAAAAAAAAAAAAAAACH5BAAAAAAALAAAAAA8ACgAAAS08MhJq7046827/2AojmRpnmgaIgJREAKipsZQ3HgxGHNpuLkcgdcT2YLBQXGFbMqWHkETKYB6gFMcwdrJIrkcrHcL1ki9t2o5g0Dfnp2AfE6vg45Z5afOp4N+WUMgfYQhNU07IYR9IywuMHCDi3ZrGJOUlRaXfpmam3Kdnp+hFZ+gpBOmAaipppUAsLGwqrK1tre4uba0ur2+vby/wsPExcbHyMnKy8zNzs/Q0dLT1NXW18sRADs=",
    "base64",
  ),
  webp: Buffer.from(
    "UklGRvIAAABXRUJQVlA4IOYAAADQBgCdASo8ACgAPslaoEunpaMhsBqsAPAZCWgAwFw+OZ+98bwiW3kgVB9+oniBUfK8HfUokyDhnINidPmizAAA/t4Sf6tciPcH7nK9tOiS55vxmXm+fzw6pr9iI8Oi+8b5OrD/wFidXiSZsIbuuQDUhrHTf377x6krFdVPSA3GrZAIy+H8tx1/XxzQ8Ee0W/M4v12vcPV8P8sGwX/QeXwxLWD8oGsXzlQ/6tqDCaFkbxozL8gTfDHKJfyb+C7EkX5Yu+8VfOhnzOJa1j+rbuKu8pd2/Ef5Qx9SsT9AqwGYGdRgtoAAAA==",
    "base64",
  ),
};
export type Sample = keyof typeof pictures;
/** The media id of a sample. */
export const idOf = (name: Sample) => "picture-" + name;
export const gallery = (names = Object.keys(pictures) as Sample[]) =>
  new Map<string, Uint8Array>(
    names.map((name) => [idOf(name), pictures[name]]),
  );

export const figure = (
  id: string,
  { alt = "", caption = "", width = 0, align = "", bare = false } = {},
) =>
  `<figure${width ? ` data-width="${width}"` : ""}${align ? ` data-align="${align}"` : ""}>` +
  `<img src="/api/media/${id}"${bare ? "" : ` alt="${alt}"`}>` +
  (caption ? `<figcaption>${caption}</figcaption>` : "") +
  "</figure>";
let count = 0;
export const note = (text: string) =>
  `<span data-footnote="note-${String(++count).padStart(6, "0")}">${text}</span>`;

/** Two chapters with notes and pictures in every place that can hold them. */
export function illustrated(): Project {
  const p = written(
    "The lantern house",
    `<p>She lit the lantern${note('An <em>oil</em> lamp, see <a href="https://example.com/lamps">lamps</a>.')} and went out, past the gate${note("Second note.<br>In two lines.")}.</p>` +
      figure(idOf("jpeg"), {
        alt: "A house & a sun",
        caption: `The <em>old</em> house${note("Drawn from memory.")}`,
        width: 60,
      }) +
      `<ul><li><p>In a list${note("From a list.")}</p>${figure(idOf("png"), { alt: "See-through", width: 40, align: "left" })}</li></ul>` +
      `<table><tbody><tr><th><p>Head${note("From a table.")}</p></th><td>${figure(idOf("turned"), { alt: "Turned", caption: "In a cell" })}</td></tr></tbody></table>` +
      `<blockquote><p>Quoted${note("From a quotation.")}</p></blockquote>` +
      "<p>The end of the scene.</p>",
  );
  p.author = "Mara O’Neill";
  p.acts[0].chapters[0].title = "Light";
  p.acts[0].chapters.push({
    ...newChapter(),
    title: "Dark",
    scenes: [
      {
        ...newScene(),
        html: true,
        body:
          `<p>A new chapter counts from one${note("First of the second chapter.")}.</p>` +
          figure(idOf("gif"), { width: 50, align: "right" }) +
          figure(idOf("webp"), { bare: true, caption: "Another kind" }) +
          figure("not-there-at-all", { alt: "A lost [picture]" }) +
          `<p>Nothing in it${note(" ")}.</p>`,
      },
    ],
  });
  return p;
}
export const actOf = (title: string) => ({ ...newAct(), title });
