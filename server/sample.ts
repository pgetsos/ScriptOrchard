// "The Lantern Tide", a short original sample: one act, two chapters, five
// scenes, a linked Codex and a branching conversation with a choice, a
// variable and a quest. Every call returns fresh identifiers.
import { id, type Entry, type Project, type Scene } from "../shared/model.ts";
import { choice, line } from "../shared/game.ts";

type Cast = Record<
  "mara" | "esther" | "ivo" | "quay" | "glass" | "street" | "thread" | "key",
  Entry
>;

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Paragraphs use [[key|shown text]] for Codex links, as the editor stores them.
function prose(cast: Cast, ...paragraphs: string[]) {
  return paragraphs
    .map(
      (p) =>
        "<p>" +
        escape(p).replace(
          /\[\[(\w+)\|([^\]]+)\]\]/g,
          (_, key: keyof Cast, text) => {
            const ref = cast[key].id;
            return `<span data-codex="${ref}" class="reference" data-entry="${ref}">${text}</span>`;
          },
        ) +
        "</p>",
    )
    .join("");
}

const entry = (
  title: string,
  category: string,
  tags: string[],
  aliases: string[],
  body: string,
): Entry => ({
  id: id(),
  title,
  category,
  tags,
  aliases,
  body,
  always: false,
  manual: false,
});

export function sampleProject(): Project {
  const cast: Cast = {
    mara: entry(
      "Mara Vale",
      "Characters",
      ["Cartographer", "Protagonist"],
      ["Mara"],
      "A harbour cartographer who measures everything twice. She keeps her aunt's charts in a tin under the bed and has not opened it in three years.",
    ),
    esther: entry(
      "Esther Vale",
      "Characters",
      ["Surveyor", "Missing"],
      ["Esther", "Aunt Esther"],
      "Mara's aunt. She surveyed the tidal channels for the harbour board and vanished the night of the last lantern tide. Writes in blue ink, always.",
    ),
    ivo: entry(
      "Ivo Reed",
      "Characters",
      ["Ferryman", "Old friend"],
      ["Ivo"],
      "Runs the last ferry from North Quay. Grew up two doors from Mara and still owes her a pencil. Says less than he knows.",
    ),
    quay: entry(
      "North Quay",
      "Locations",
      ["Harbour", "Ferry landing"],
      ["the quay"],
      "Stone landing at the mouth of the harbour. The lamps along its edge are lit only on the night of the lantern tide.",
    ),
    glass: entry(
      "Glass House",
      "Locations",
      ["Observatory", "West bluff"],
      ["the observatory"],
      "A disused tide observatory on the west bluff, all iron ribs and cracked panes. Esther kept her instruments there.",
    ),
    street: entry(
      "Saltwater Street",
      "Locations",
      ["Old town", "Home"],
      ["Saltwater"],
      "A steep lane of narrow houses in the old town. Mara lives at number nine, above a shuttered chandlery.",
    ),
    thread: entry(
      "Red Thread",
      "Objects",
      ["Clue", "Family"],
      ["scarlet thread"],
      "Esther tied red thread to anything she meant to come back for. Mara finds a length of it on every clue her aunt left.",
    ),
    key: entry(
      "The Channel Key",
      "Objects",
      ["Brass", "Heirloom"],
      ["Channel Key", "brass key"],
      "A brass key stamped with the harbour board's crest. It opens the tide gauge in the Glass House.",
    ),
  };
  cast.mara.relations = [
    {
      id: id(),
      other: cast.esther.id,
      description: "Niece; searching for her",
    },
    { id: id(), other: cast.ivo.id, description: "Childhood friend" },
  ];
  cast.esther.relations = [
    {
      id: id(),
      other: cast.glass.id,
      description: "Kept her instruments there",
    },
  ];
  cast.key.relations = [
    { id: id(), other: cast.glass.id, description: "Opens the tide gauge" },
  ];
  const scene = (
    title: string,
    summary: string,
    place: Entry,
    who: Entry[],
    status: string,
    ...paragraphs: string[]
  ): Scene => ({
    id: id(),
    title,
    summary,
    body: prose(cast, ...paragraphs),
    html: true,
    location: place.id,
    cast: who.map((e) => e.id),
    status,
  });
  const letter = scene(
    "A Letter at Dusk",
    "Mara receives a letter in her missing aunt's handwriting.",
    cast.street,
    [cast.mara, cast.esther],
    "Complete",
    "The letter came up [[street|Saltwater Street]] with the lamplighter, tucked between a fish bill and a notice about the harbour dues. [[mara|Mara]] knew the hand before she had the envelope open. Nobody else looped their capitals like that.",
    "Come down to the quay on the last ferry, it said, in blue ink. Bring the key. Do not bring anyone who will want to explain things to you.",
    "Three years without a word, and [[esther|Aunt Esther]] still managed to sound as if she were only running late.",
  );
  const quay = scene(
    "North Quay",
    "Ivo hands over a brass box left for Mara at the ferry office.",
    cast.quay,
    [cast.mara, cast.ivo],
    "Draft",
    "The lamps along [[quay|North Quay]] were lit for the first time in years, one by one, as if someone were counting them. [[ivo|Ivo]] was waiting by the ferry office with his collar up and a brass box under his arm.",
    '"Someone left this for you," he said. "Paid the fare, too. Didn\'t wait for the boat."',
    "[[mara|Mara]] turned the box over. A short length of [[thread|red thread]] was knotted around the catch, tight and neat, the way her aunt tied everything she meant to come back for.",
  );
  const thread = scene(
    "Red Thread",
    "Inside the box: the Channel Key and a chart marked with thread.",
    cast.quay,
    [cast.mara, cast.ivo, cast.esther],
    "Draft",
    "Inside the box lay [[key|the Channel Key]], cold and heavier than it looked, and a folded chart of the western channels. Someone had stitched a line across the paper in [[thread|scarlet thread]], from the quay to the bluff.",
    '"That\'s the old observatory," [[ivo|Ivo]] said. "Nobody goes up there."',
    '"Somebody does," said [[mara|Mara]], and pointed to the date pencilled beside the last stitch. It was tomorrow\'s.',
  );
  const glass = scene(
    "The Glass House",
    "Mara climbs to the observatory and finds the tide gauge reset.",
    cast.glass,
    [cast.mara],
    "Planned",
    "The [[glass|Glass House]] smelled of rust and rain. Half the panes were gone; the rest held the grey morning like water in a bowl.",
    "The tide gauge stood in the centre of the room, its brass door locked. [[key|The Channel Key]] turned without a sound. Inside, the paper drum had been changed recently, and the pen still held a bead of blue ink.",
    "Someone had been measuring the tide. Every night, for three years.",
  );
  const water = scene(
    "Low Water",
    "At the lowest tide Mara follows the thread across the flats.",
    cast.quay,
    [cast.mara, cast.esther],
    "Planned",
    "At low water the harbour gave back what it usually kept: ribs of old boats, a cart wheel, a path of flat stones nobody remembered laying.",
    "Every tenth stone had a twist of [[thread|red thread]] tied to an iron ring. [[mara|Mara]] followed them out until the town was only a line of lamps behind her.",
    "Ahead, a lantern moved on the sand, steady and unhurried, like someone who had been waiting a long time and could wait a little longer.",
  );
  // A conversation at North Quay: a choice changes Ivo's trust, and only a
  // trusting Ivo agrees to come, which completes the quest.
  const trust = {
    id: id(),
    title: "Ivo's trust",
    kind: "Number",
    initial: 0,
    character: cast.ivo.id,
  };
  const quest = {
    id: id(),
    title: "Answer the letter",
    objectives: "Reach the Glass House before the next tide.",
    requirements: "Ivo must trust Mara enough to row her across.",
    rewards: "Ivo joins the search.",
    dependencies: [],
    conditions: [],
    effects: [],
  };
  const say = (speaker: Entry, text: string) => ({
    ...line(quay.id),
    speaker: speaker.title,
    character: speaker.id,
    text,
  });
  const offer = say(cast.ivo, "Someone left this for you. Paid the fare, too.");
  const asked = say(
    cast.ivo,
    "A woman in a grey coat. She knew your name. She knew mine.",
  );
  const taken = say(cast.ivo, "Suit yourself. You always did.");
  const decide = say(
    cast.mara,
    "The chart ends at the Glass House. I'm going tonight.",
  );
  const together = say(
    cast.ivo,
    "Then I'll bring the lantern. Mind the third step, it's rotten.",
  );
  const alone = say(
    cast.ivo,
    "I'll keep the lamp lit on the quay. Come back before the tide turns.",
  );
  const go = (
    text: string,
    target: string,
    extra: Partial<ReturnType<typeof choice>> = {},
  ) => ({
    ...choice(),
    text,
    target,
    ...extra,
  });
  offer.choices = [
    go("Ask who left it", asked.id, {
      consequence: "Ivo appreciates being asked.",
      effects: [{ variable: trust.id, op: "add", value: 1 }],
    }),
    go("Take the box without a word", taken.id, {
      consequence: "Ivo feels brushed aside.",
      effects: [{ variable: trust.id, op: "add", value: -1 }],
    }),
  ];
  asked.choices = [go("Continue", decide.id)];
  taken.choices = [go("Continue", decide.id)];
  decide.choices = [
    go("Ask Ivo to come", together.id, {
      conditions: [{ variable: trust.id, op: ">=", value: 1 }],
      quest: quest.id,
    }),
    go("Go alone", alone.id),
  ];
  const [act, one, two] = [id(), id(), id()];
  return {
    version: 1,
    title: "The Lantern Tide",
    author: "Script Orchard sample",
    goal: 500,
    acts: [
      {
        id: act,
        title: "The Crossing",
        chapters: [
          { id: one, title: "The Last Ferry", scenes: [letter, quay, thread] },
          { id: two, title: "Blue Ink", scenes: [glass, water] },
        ],
      },
    ],
    entries: Object.values(cast),
    snippets: [
      {
        id: id(),
        title: "The lantern tide",
        body: "Once a generation the spring tide falls low enough to uncover the old causeway. The harbour lights its lamps so that anyone crossing can find the way back.",
        pinned: true,
        date: new Date().toISOString().slice(0, 10),
      },
    ],
    chats: [],
    events: [
      {
        id: id(),
        title: "Esther disappears",
        when: "Three years ago",
        scene: "",
        body: "The last lantern tide. Esther is seen walking toward the bluff.",
        order: 0,
      },
      {
        id: id(),
        title: "The letter arrives",
        when: "Day 1, dusk",
        scene: letter.id,
        body: "Blue ink, Esther's hand.",
        order: 1,
      },
      {
        id: id(),
        title: "The box at the quay",
        when: "Day 1, night",
        scene: quay.id,
        body: "Ivo hands over the Channel Key.",
        order: 2,
      },
      {
        id: id(),
        title: "Low water",
        when: "Day 2, dawn",
        scene: water.id,
        body: "The causeway uncovers.",
        order: 3,
      },
    ],
    game: {
      lines: [offer, asked, taken, decide, together, alone],
      variables: [trust],
      quests: [quest],
    },
  };
}
