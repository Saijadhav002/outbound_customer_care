type KnowledgeDocument = {
  id: string;
  title: string;
  answer: string;
};

const approvedKnowledge: KnowledgeDocument[] = [
  {
    id: "product-purpose",
    title: "What the LEO Fire Extinguisher Ball is",
    answer: "The LEO Fire Extinguisher Ball is a fire-safety product. For this POC, we can share only the approved product description and not make claims about guaranteed fire suppression or suitability for every fire type. A trained team member can explain the product instructions."
  },
  {
    id: "complimentary-with-insurance",
    title: "Why the fire extinguisher is complimentary with ICICI Lombard insurance",
    answer: "The fire extinguisher is complimentary with the customer's ICICI Lombard insurance purchase. This call is only to coordinate delivery to the saved address. The approved information does not state any additional eligibility rule, insurance coverage, claim benefit, or delivery date."
  },
  {
    id: "installation",
    title: "Installation and placement",
    answer: "Please follow the instructions supplied with the product. I do not have a verified installation or placement instruction in this demo knowledge base. I can arrange a team member to guide you."
  },
  {
    id: "price-and-payment",
    title: "Price and payment",
    answer: "This conversation is about the complimentary product associated with the insurance purchase. I cannot collect payment or confirm any additional charge. A team member can clarify any billing question."
  },
  {
    id: "certification-and-guarantee",
    title: "Safety, certification, and guarantees",
    answer: "I do not have verified certification, guarantee, or performance details available in this demo. I will not guess. I can arrange a product specialist to provide the verified documentation."
  }
];

export type EmbeddingProvider = (text: string) => Promise<number[]>;
const knowledgeEmbeddings = new WeakMap<EmbeddingProvider, Promise<number[][]>>();

function cosineSimilarity(left: number[], right: number[]) {
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftMagnitude += left[index] * left[index];
    rightMagnitude += right[index] * right[index];
  }
  const magnitude = Math.sqrt(leftMagnitude * rightMagnitude);
  return magnitude ? dot / magnitude : 0;
}

async function getKnowledgeEmbeddings(embedText: EmbeddingProvider) {
  let embeddings = knowledgeEmbeddings.get(embedText);
  if (!embeddings) {
    embeddings = Promise.all(approvedKnowledge.map((document) =>
      embedText(
        `task: search result | title: ${document.title} | text: ${document.answer}`
      )
    ));
    knowledgeEmbeddings.set(embedText, embeddings);
    void embeddings.catch(() => knowledgeEmbeddings.delete(embedText));
  }
  return embeddings;
}

export async function findApprovedFaq(question: string, embedText: EmbeddingProvider) {
  if (!question.trim()) return null;

  const [queryEmbedding, documentEmbeddings] = await Promise.all([
    embedText(`task: search result | query: ${question}`),
    getKnowledgeEmbeddings(embedText)
  ]);

  let bestIndex = -1;
  let bestScore = -1;
  for (let index = 0; index < documentEmbeddings.length; index += 1) {
    const score = cosineSimilarity(queryEmbedding, documentEmbeddings[index]);
    if (score > bestScore) {
      bestIndex = index;
      bestScore = score;
    }
  }

  if (bestIndex < 0 || bestScore < 0.35) return null;
  const document = approvedKnowledge[bestIndex];
  return { id: document.id, title: document.title, answer: document.answer, relevance: bestScore };
}
