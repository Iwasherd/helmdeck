// Pools of "fun verbs" for the "agent is working" indicator. Extracted from app.js (Stage C).
// The text depends on the kind of activity (think/read/search/edit/run/web); neutral
// GENERIC_FLAVOR words are mixed into every case. pickWord takes an rng for testability.

export const GENERIC_FLAVOR = [
  'Working', 'Wrangling', 'Juggling', 'Tinkering', 'Hustling', 'Toiling', 'Cooking',
  'Brewing', 'Noodling', 'Finessing', 'Jamming', 'Riffing', 'Beavering', 'Grinding',
  'Cranking', 'Vibing', 'Conjuring', 'Orchestrating', 'Percolating', 'Marinating',
  'Whirring', 'Humming', 'Buzzing', 'Chugging', 'Spinning', 'Churning', 'Bustling',
  'Plugging away', 'Cooking up', 'Making magic', 'Spinning plates', 'Herding cats',
  'Doing the thing', 'Wizarding', 'Big-braining', 'Galaxy-braining', 'Vibe-coding',
  'Reticulating splines', 'Summoning', 'Channeling', 'Tinkering away', 'Hamster-wheeling',
];

export const WORD_POOLS = {
  think: [
    'Thinking', 'Pondering', 'Musing', 'Reflecting', 'Contemplating', 'Ruminating',
    'Cogitating', 'Deliberating', 'Meditating', 'Reasoning', 'Considering', 'Brainstorming',
    'Ideating', 'Conceptualizing', 'Theorizing', 'Hypothesizing', 'Speculating', 'Wondering',
    'Daydreaming', 'Mulling', 'Brooding', 'Puzzling', 'Figuring', 'Reckoning', 'Surmising',
    'Inferring', 'Deducing', 'Strategizing', 'Scheming', 'Plotting', 'Planning', 'Weighing',
    'Chewing it over', 'Digesting', 'Processing', 'Untangling', 'Connecting dots',
    'Synthesizing', 'Conjecturing', 'Envisioning', 'Imagining', 'Dreaming up',
    'Gathering thoughts', 'Lining up neurons', 'Spinning gears', 'Consulting the muses',
    'Divining', 'Pontificating', 'Philosophizing', 'Mind-mapping', 'Sketching ideas',
    'Working it out', 'Sizing it up', 'Joining the dots', 'Thinking it through',
    'Putting it together', 'Mapping the plan', 'Sorting it out', 'Sleeping on it',
  ],
  read: [
    'Reading', 'Skimming', 'Scanning', 'Perusing', 'Browsing', 'Studying', 'Inspecting',
    'Examining', 'Reviewing', 'Surveying', 'Eyeballing', 'Devouring', 'Absorbing', 'Parsing',
    'Digesting', 'Poring over', 'Leafing through', 'Flipping through', 'Scrolling', 'Tracing',
    'Interpreting', 'Annotating', 'Cataloging', 'Indexing', 'Glancing over', 'Peeking',
    'Snooping', 'Auditing', 'Cross-referencing', 'Speed-reading', 'Re-reading', 'Soaking it up',
    'Taking notes', 'Decoding', 'Sizing up the code', 'Mapping the codebase', 'Walking the tree',
    'Following the trail', 'Skimming the docs', 'Reading the room', 'Getting the gist',
    'Connecting the pieces', 'Picking it apart', 'Tracing the logic', 'Studying the layout',
  ],
  search: [
    'Searching', 'Grepping', 'Hunting', 'Scouring', 'Combing', 'Sleuthing', 'Sniffing around',
    'Tracking', 'Trailing', 'Chasing', 'Digging', 'Excavating', 'Foraging', 'Scavenging',
    'Mining', 'Prospecting', 'Fishing', 'Trawling', 'Probing', 'Locating', 'Pinpointing',
    'Ferreting out', 'Rummaging', 'Hunting down', 'Detecting', 'Uncovering', 'Unearthing',
    'Spotting', 'Seeking', 'Querying', 'Filtering', 'Sifting', 'Crawling', 'Pattern-matching',
    'Needle-in-haystacking', 'Following clues', 'Casing the codebase', 'Chasing leads',
    'Tracking it down', 'Cross-checking', 'Scanning for matches', 'Snooping through files',
  ],
  edit: [
    'Writing', 'Editing', 'Crafting', 'Coding', 'Composing', 'Authoring', 'Drafting',
    'Refactoring', 'Patching', 'Tweaking', 'Tuning', 'Polishing', 'Refining', 'Honing',
    'Sculpting', 'Shaping', 'Molding', 'Forging', 'Wiring up', 'Stitching', 'Weaving',
    'Assembling', 'Building', 'Constructing', 'Rewriting', 'Reworking', 'Massaging the code',
    'Fixing', 'Mending', 'Tidying up', 'Formatting', 'Typing away', 'Hammering it out',
    'Penning', 'Scribbling', 'Chiseling', 'Whittling', 'Templating', 'Scaffolding',
    'Bootstrapping', 'Plumbing it in', 'Knitting it together', 'Laying down code',
    'Sprinkling magic', 'Touching up', 'Cleaning up', 'Wiring the pieces',
  ],
  run: [
    'Running', 'Executing', 'Launching', 'Firing it up', 'Spinning up', 'Compiling',
    'Building', 'Bundling', 'Crunching', 'Churning', 'Grinding', 'Processing', 'Booting',
    'Initializing', 'Installing', 'Fetching deps', 'Deploying', 'Provisioning', 'Orchestrating',
    'Chugging along', 'Number-crunching', 'Batch-processing', 'Pipelining', 'Transpiling',
    'Linking', 'Packaging', 'Testing', 'Linting', 'Migrating', 'Seeding', 'Warming up',
    'Kicking the tires', 'Pulling levers', 'Turning the crank', 'Pressing go',
    'Letting it rip', 'Cooking with gas', 'Flipping switches', 'Running the gauntlet',
  ],
  web: [
    'Browsing', 'Surfing', 'Fetching', 'Loading', 'Crawling', 'Navigating', 'Scraping',
    'Pinging', 'Querying', 'Requesting', 'Downloading', 'Streaming', 'Tunneling', 'Connecting',
    'Retrieving', 'Polling', 'Reaching out', 'Knocking on the API', 'Dialing in', 'Looking it up',
    'Googling', 'Researching', 'Opening tabs', 'Clicking around', 'Screenshotting',
    'Reading the page', 'Skimming results', 'Surfing the web', 'Chasing links',
    'Following the rabbit hole', 'Phoning home', 'Hitting the endpoint', 'Trawling the web',
  ],
};

// Pool for a category = specific words + neutral ones.
export function poolFor(cat) {
  return (WORD_POOLS[cat] || []).concat(GENERIC_FLAVOR);
}

// Random word from the category pool. rng is injected for deterministic tests.
export function pickWord(cat, rng = Math.random) {
  const pool = poolFor(cat);
  return pool[Math.floor(rng() * pool.length)] || 'Working';
}
