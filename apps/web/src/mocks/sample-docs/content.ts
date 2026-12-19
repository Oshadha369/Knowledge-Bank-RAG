/**
 * Original sample text for the mock API. Written for this project, so it carries no license
 * restrictions. Plain ASCII only: the PDF writer uses standard fonts.
 */
export type SampleKey = "cell-biology" | "microeconomics" | "world-history" | "study-guide";

export interface SamplePage {
  heading: string;
  paragraphs: string[];
  /** Turns the page as it is shown, in degrees. Used to test highlights on turned pages. */
  rotate?: 90 | 180 | 270;
}

export interface SampleDoc {
  key: SampleKey;
  title: string;
  pages: SamplePage[];
}

export const SAMPLE_DOCS: Record<SampleKey, SampleDoc> = {
  "cell-biology": {
    key: "cell-biology",
    title: "Cell Biology Notes",
    pages: [
      {
        heading: "Cells and Their Membranes",
        paragraphs: [
          "Every living thing is made of cells. A cell is the smallest unit that can carry out the processes of life, such as taking in energy, growing and reproducing. Cells are surrounded by a thin membrane that controls what enters and leaves.",
          "The cell membrane is made of two layers of fat-like molecules called phospholipids. Because of this structure the membrane is selectively permeable: water and small molecules pass through easily, while large molecules and charged particles need help from special proteins.",
        ],
      },
      {
        heading: "Osmosis",
        paragraphs: [
          "Osmosis is the movement of water across a selectively permeable membrane from a region of lower solute concentration to a region of higher solute concentration. Water moves in this way until the concentrations on both sides are balanced.",
          "In a classroom experiment, a potato slice placed in salty water loses mass because water leaves its cells by osmosis, while a slice in pure water gains mass. Plant cells placed in pure water become firm, a state called turgor, because the cell wall resists the extra water.",
        ],
      },
      {
        heading: "Diffusion and Active Transport",
        paragraphs: [
          "Diffusion is the net movement of particles from a region where they are more concentrated to a region where they are less concentrated. It needs no energy from the cell. Oxygen entering a cell and carbon dioxide leaving it are common examples.",
          "Active transport moves particles against their concentration gradient, from low concentration to high concentration. This requires energy in the form of ATP. Nerve cells use active transport to pump sodium and potassium ions across their membranes.",
        ],
      },
      {
        heading: "Organelles",
        paragraphs: [
          "The nucleus stores the genetic material and directs the activities of the cell. Mitochondria release energy from food through cellular respiration, which is why they are often called the powerhouses of the cell.",
          "Chloroplasts, found in plant cells, capture light energy and use it to make sugars in a process called photosynthesis. Ribosomes build proteins by following instructions copied from the genetic material.",
        ],
      },
    ],
  },
  microeconomics: {
    key: "microeconomics",
    title: "Microeconomics Summary",
    pages: [
      {
        heading: "Scarcity and Choice",
        paragraphs: [
          "Economics begins with scarcity: people want more than the available resources can provide. Because of scarcity, every choice has an opportunity cost, which is the value of the best alternative that was given up.",
          "A student who spends an evening studying instead of working a paid shift pays an opportunity cost equal to the wages they could have earned. Economists use this idea to compare choices fairly.",
        ],
      },
      {
        heading: "Supply and Demand",
        paragraphs: [
          "The law of demand states that, when the price of a good rises and nothing else changes, buyers want to purchase less of it. The law of supply states that producers offer more of a good when its price rises.",
          "The market price settles where the quantity demanded equals the quantity supplied. This is called the equilibrium price. If the price is above equilibrium there is a surplus, and sellers lower prices until the surplus disappears.",
        ],
      },
      {
        heading: "Elasticity",
        paragraphs: [
          "Price elasticity of demand measures how strongly the quantity demanded responds to a change in price. Demand is elastic when a small price change causes a large change in quantity, which is typical for luxuries and goods with many substitutes.",
          "Demand is inelastic when buyers keep purchasing almost the same amount even if the price rises, as with salt or essential medicine. Sellers of inelastic goods can raise prices and increase their total revenue.",
        ],
      },
      {
        heading: "Market Failure",
        paragraphs: [
          "A market fails when it does not allocate resources efficiently. A common cause is an externality, a cost or benefit that falls on people who are not part of the transaction. Pollution from a factory is a negative externality.",
          "Governments respond to externalities with taxes, subsidies and regulations. A tax on pollution makes producers pay the full cost of their choices, which moves the market closer to an efficient outcome.",
        ],
      },
    ],
  },
  "world-history": {
    key: "world-history",
    title: "World History Overview",
    pages: [
      {
        heading: "Early Civilizations",
        paragraphs: [
          "The first cities appeared more than five thousand years ago in river valleys such as Mesopotamia, Egypt, the Indus Valley and northern China. Reliable harvests from flooding rivers allowed farmers to produce a surplus of food.",
          "With a food surplus, some people became craftspeople, traders, priests and rulers. Writing was invented to keep records of trade and taxes, and it later carried laws, stories and science.",
        ],
      },
      {
        heading: "The Printing Revolution",
        paragraphs: [
          "Around 1450 Johannes Gutenberg developed a printing press that used movable metal type in Europe. Books, which had been copied by hand, could now be produced quickly and at a much lower cost.",
          "Cheaper books spread literacy and new ideas. Scientists could share results with readers in distant cities, and reformers could reach large audiences, which helped drive the Renaissance and the Reformation.",
        ],
      },
      {
        heading: "The Industrial Revolution",
        paragraphs: [
          "The Industrial Revolution began in Britain in the late eighteenth century. Machines driven by steam power replaced hand work in textile factories, and railways moved goods and people faster than ever before.",
          "Cities grew quickly as families moved from farms to factories. Wages rose over time, but early factory workers faced long hours and unsafe conditions, which led to new labor laws and trade unions.",
        ],
      },
      {
        heading: "The Twentieth Century",
        paragraphs: [
          "Two world wars and the Cold War shaped the twentieth century. After 1945 many colonies in Asia and Africa gained independence, and the number of countries in the world more than tripled.",
          "Advances in medicine, agriculture and communication raised living standards and population growth. The invention of the internet near the end of the century connected people across the globe.",
        ],
      },
    ],
  },
  "study-guide": {
    key: "study-guide",
    title: "Study Skills Guide",
    pages: [
      {
        heading: "Planning Your Study",
        paragraphs: [
          "This sample stands in for a converted Word document. In the mock API every file that is not a PDF is shown through a prepared PDF like this one.",
          "Short, regular sessions help memory more than one long session before an exam. Plan study blocks of about forty minutes and take a short break between them.",
        ],
      },
      {
        heading: "Active Recall",
        paragraphs: [
          "Testing yourself is more effective than reading the same page again. Close the book, write down everything you remember, and then check what you missed.",
          "Spread your reviews over several days. Each time you recall an idea after a gap, the memory becomes stronger and lasts longer.",
        ],
      },
    ],
  },
};

/** A passage the mock assistant can quote. `quote` appears word for word in the sample PDF. */
export interface Passage {
  doc: SampleKey;
  page: number;
  quote: string;
  summary: string;
}

export const PASSAGES: readonly Passage[] = [
  {
    doc: "cell-biology",
    page: 1,
    quote: "The cell membrane is made of two layers of fat-like molecules called phospholipids.",
    summary:
      "The cell membrane is built from two layers of phospholipids, which makes it selectively permeable.",
  },
  {
    doc: "cell-biology",
    page: 2,
    quote:
      "Osmosis is the movement of water across a selectively permeable membrane from a region of lower solute concentration to a region of higher solute concentration.",
    summary:
      "Osmosis is the movement of water across a selectively permeable membrane, from the side with fewer dissolved particles to the side with more.",
  },
  {
    doc: "cell-biology",
    page: 3,
    quote: "Active transport moves particles against their concentration gradient",
    summary:
      "Active transport moves particles against their concentration gradient and needs energy from ATP, unlike diffusion.",
  },
  {
    doc: "cell-biology",
    page: 4,
    quote: "Mitochondria release energy from food through cellular respiration",
    summary:
      "Mitochondria release energy from food through cellular respiration, so they are called the powerhouses of the cell.",
  },
  {
    doc: "microeconomics",
    page: 1,
    quote:
      "every choice has an opportunity cost, which is the value of the best alternative that was given up",
    summary:
      "Because resources are scarce, every choice has an opportunity cost: the value of the best alternative given up.",
  },
  {
    doc: "microeconomics",
    page: 2,
    quote: "The market price settles where the quantity demanded equals the quantity supplied.",
    summary:
      "The market price settles at the equilibrium, where the quantity demanded equals the quantity supplied.",
  },
  {
    doc: "microeconomics",
    page: 3,
    quote:
      "Demand is inelastic when buyers keep purchasing almost the same amount even if the price rises",
    summary:
      "Demand is inelastic when buyers keep purchasing almost the same amount even if the price rises, as with essential medicine.",
  },
  {
    doc: "world-history",
    page: 1,
    quote: "Reliable harvests from flooding rivers allowed farmers to produce a surplus of food.",
    summary:
      "The first cities grew in river valleys, where reliable harvests gave farmers a surplus of food.",
  },
  {
    doc: "world-history",
    page: 2,
    quote: "Johannes Gutenberg developed a printing press that used movable metal type",
    summary:
      "Around 1450 Johannes Gutenberg developed a printing press with movable metal type, which made books much cheaper.",
  },
  {
    doc: "world-history",
    page: 3,
    quote: "Machines driven by steam power replaced hand work in textile factories",
    summary:
      "The Industrial Revolution began in Britain, where steam-powered machines replaced hand work in textile factories.",
  },
  {
    doc: "study-guide",
    page: 2,
    quote: "Testing yourself is more effective than reading the same page again.",
    summary:
      "Testing yourself works better than rereading: close the book and write down what you remember.",
  },
];
