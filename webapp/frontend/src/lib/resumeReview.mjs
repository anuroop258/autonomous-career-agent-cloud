// Single-JD text alignment. No network or external inference.
const DICT = {
  "Python": [
    "python"
  ],
  "Java": [
    "java"
  ],
  "JavaScript": [
    "javascript",
    "ecmascript"
  ],
  "TypeScript": [
    "typescript"
  ],
  "C++": [
    "c++"
  ],
  "C#": [
    "c#"
  ],
  ".NET": [
    ".net",
    "dotnet"
  ],
  "SQL": [
    "sql"
  ],
  "React": [
    "react",
    "reactjs",
    "react.js"
  ],
  "Angular": [
    "angular"
  ],
  "Vue": [
    "vue",
    "vue.js"
  ],
  "Node.js": [
    "node.js",
    "nodejs"
  ],
  "HTML": [
    "html"
  ],
  "CSS": [
    "css"
  ],
  "Git": [
    "git"
  ],
  "Linux": [
    "linux"
  ],
  "AWS": [
    "aws",
    "amazon web services"
  ],
  "Azure": [
    "azure"
  ],
  "Google Cloud": [
    "gcp",
    "google cloud"
  ],
  "Docker": [
    "docker"
  ],
  "Kubernetes": [
    "kubernetes",
    "k8s"
  ],
  "CI/CD": [
    "ci/cd",
    "continuous integration and continuous delivery",
    "continuous integration and continuous deployment"
  ],
  "Terraform": [
    "terraform"
  ],
  "Jenkins": [
    "jenkins"
  ],
  "REST APIs": [
    "rest api",
    "restful",
    "rest apis"
  ],
  "FastAPI": [
    "fastapi"
  ],
  "Django": [
    "django"
  ],
  "Flask": [
    "flask"
  ],
  "Spring Boot": [
    "spring boot"
  ],
  "Machine learning": [
    "machine learning",
    "ml"
  ],
  "Deep learning": [
    "deep learning"
  ],
  "Generative AI": [
    "generative ai",
    "genai",
    "gen ai"
  ],
  "LLMs": [
    "llm",
    "llms",
    "large language model",
    "large language models"
  ],
  "RAG": [
    "rag",
    "retrieval augmented generation",
    "retrieval-augmented generation"
  ],
  "Agentic AI": [
    "agentic ai",
    "ai agents"
  ],
  "NLP": [
    "nlp",
    "natural language processing"
  ],
  "Computer vision": [
    "computer vision"
  ],
  "PyTorch": [
    "pytorch"
  ],
  "TensorFlow": [
    "tensorflow"
  ],
  "scikit-learn": [
    "scikit-learn",
    "sklearn"
  ],
  "Pandas": [
    "pandas"
  ],
  "NumPy": [
    "numpy"
  ],
  "LangChain": [
    "langchain"
  ],
  "LangGraph": [
    "langgraph"
  ],
  "Vector databases": [
    "vector databases",
    "vector database"
  ],
  "Data analysis": [
    "data analysis",
    "data analytics"
  ],
  "Data engineering": [
    "data engineering"
  ],
  "Excel": [
    "excel"
  ],
  "Power BI": [
    "power bi",
    "powerbi"
  ],
  "Tableau": [
    "tableau"
  ],
  "Statistics": [
    "statistics",
    "statistical analysis"
  ],
  "Spark": [
    "spark",
    "pyspark"
  ],
  "Airflow": [
    "airflow"
  ],
  "Selenium": [
    "selenium"
  ],
  "Playwright": [
    "playwright"
  ],
  "Manual testing": [
    "manual testing"
  ],
  "Test automation": [
    "test automation",
    "automation testing"
  ],
  "Cybersecurity": [
    "cybersecurity",
    "information security"
  ],
  "Accounting": [
    "accounting",
    "bookkeeping"
  ],
  "Tally": [
    "tally"
  ],
  "Financial analysis": [
    "financial analysis",
    "financial modelling",
    "financial modeling"
  ],
  "GST": [
    "gst"
  ],
  "Sales": [
    "sales",
    "business development"
  ],
  "CRM": [
    "crm",
    "salesforce",
    "hubspot"
  ],
  "Digital marketing": [
    "digital marketing"
  ],
  "SEO": [
    "seo",
    "search engine optimization"
  ],
  "Recruitment": [
    "recruitment",
    "talent acquisition"
  ],
  "Customer support": [
    "customer support",
    "customer service"
  ],
  "Project management": [
    "project management",
    "scrum"
  ],
  "AutoCAD": [
    "autocad"
  ],
  "SolidWorks": [
    "solidworks"
  ],
  "MATLAB": [
    "matlab"
  ],
  "Embedded systems": [
    "embedded systems",
    "embedded c"
  ],
  "IoT": [
    "iot",
    "internet of things"
  ],
  "MySQL": [
    "mysql"
  ],
  "PostgreSQL": [
    "postgresql",
    "postgres"
  ],
  "SQLite": [
    "sqlite"
  ],
  "GitHub": [
    "github"
  ],
  "Unix": [
    "unix"
  ],
  "OpenCV": [
    "opencv"
  ],
  "FAISS": [
    "faiss"
  ],
  "ChromaDB": [
    "chromadb",
    "chroma db"
  ],
  "pgvector": [
    "pgvector"
  ],
  "ETL": [
    "etl",
    "extract transform load"
  ],
  "Continuous integration": [
    "continuous integration"
  ],
  "Continuous delivery": [
    "continuous delivery"
  ],
  "Artificial intelligence": [
    "artificial intelligence",
    "ai"
  ],
  "AWS Lambda": [
    "aws lambda"
  ],
  "Azure OpenAI": [
    "azure openai"
  ],
  "MongoDB": [
    "mongodb",
    "mongo db"
  ],
  "Redis": [
    "redis"
  ],
  "Hugging Face": [
    "hugging face",
    "huggingface"
  ],
  "OpenAI": [
    "openai"
  ],
  "Gemini": [
    "gemini"
  ],
  "Prompt engineering": [
    "prompt engineering"
  ],
  "Model evaluation": [
    "model evaluation",
    "model validation"
  ],
  "Time series": [
    "time series",
    "time-series"
  ],
  "Deep neural networks": [
    "deep neural networks"
  ],
  "Communication": [
    "communication skills",
    "written communication",
    "verbal communication"
  ],
  "Leadership": [
    "leadership"
  ],
  "Problem solving": [
    "problem solving",
    "problem-solving"
  ],
  "Agile": [
    "agile"
  ],
  "Scrum": [
    "scrum"
  ],
  "SAP": [
    "sap"
  ],
  "Figma": [
    "figma"
  ],
  "Photoshop": [
    "photoshop"
  ],
  "Microsoft Office": [
    "microsoft office",
    "ms office"
  ]
};
const STOP = new Set(["a","an","the","and","or","of","to","in","on","at","for","from","with","by","as","is","are","was","were","be","been","being","that","this","these","those","it","its","we","our","you","your","they","their","he","she","them","all","any","can","could","would","should","will","may","must","have","has","had","do","does","did","not","no","more","most","very","other","such","also","using","use","used","work","working","role","roles","job","jobs","position","positions","company","candidate","candidates","looking","hiring","apply","application","applicants","experience","experienced","year","years","skills","skill","required","requirements","requirement","qualification","qualifications","responsibilities","responsibility","ability","strong","good","excellent","knowledge","understanding","familiar","familiarity","preferred","desirable","related","field","degree","bachelor","bachelors","master","masters","team","teams","environment","including","include","based","location","locations","opportunity","opportunities","support","high","well","new","help","provide","development","develop","design","engineer","engineering","manager","senior","junior","lead","associate","specialist","professional","india","indeed","com","naukri","linkedin","fresher","freshers","entry","level","full","time","part","remote","hybrid","onsite","unknown","page","title","education","project","projects","university","college","contact","email","phone","resume","curriculum","vitae","about","salary","benefits","competitive","equal","employer","employment","gender","race","religion","disability","age","sexual","orientation","national","origin","protected","status","please","click","submit","join","offer","perks","insurance","package","responsible","essential","minimum","maximum","mandatory","optional"]);
function normalize(s){return String(s??"").normalize("NFKC").toLowerCase().replace(/[‐‑‒–—]/g,"-");}

function hasTerm(s,t){const p=t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");return new RegExp("(^|[^a-z0-9])"+p+"(?=$|[^a-z0-9])","i").test(s);}

function skillMentions(s){const n=normalize(s);return Object.entries(DICT).filter(([,a])=>a.some(t=>hasTerm(n,t))).map(([k])=>k);}

function keywordTokens(s){return (normalize(s).replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/g," ").replace(/\bgen[\s-]?ai\b/g,"generative ai").replace(/\bllms?\b/g,"large language model").replace(/\bretrieval[- ]augmented generation\b/g,"rag").replace(/\bml\b/g,"machine learning").match(/c\+\+|c#|\.net|[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*/g)||[]).filter(w=>w.length>2&&!STOP.has(w));}

export function analyzeResume(resume,jd){const r=String(resume??"").trim(), j=String(jd??"").trim();if(r.length<80||new Set(keywordTokens(r)).size<8)throw Error("Provide at least 80 characters of readable resume text.");if(j.length<60||new Set(keywordTokens(j)).size<5)throw Error("Paste a fuller job description, including responsibilities and requirements.");
const rawLines=j.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);const meaningful=rawLines.filter(x=>! /^(?:equal opportunity|we are an equal|salary\b|compensation\b|benefits\b|perks\b|about (?:us|the company)\b|how to apply\b|privacy policy\b)/i.test(x));const jdText=meaningful.join("\n")||j;
const js=skillMentions(jdText),rs=new Set(skillMentions(r)),matchedSkills=js.filter(x=>rs.has(x)),missingSkills=js.filter(x=>!rs.has(x));
const rt=new Set(keywordTokens(r)), counts=new Map();for(const t of keywordTokens(jdText))counts.set(t,(counts.get(t)||0)+1);
const skillTokens=new Set(keywordTokens(js.flatMap(k=>[k,...DICT[k]]).join(" ")));const keywords=[...counts.keys()].filter(x=>!skillTokens.has(x)).sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b)).slice(0,40);
const matchedKeywords=keywords.filter(x=>rt.has(x)),missingKeywords=keywords.filter(x=>!rt.has(x));
const skillCoverage=js.length?Math.round(100*matchedSkills.length/js.length):null,keywordCoverage=keywords.length?Math.round(100*matchedKeywords.length/keywords.length):null;
const score=skillCoverage===null?keywordCoverage??0:keywordCoverage===null?skillCoverage:Math.round(.7*skillCoverage+.3*keywordCoverage);
const evidence=r.split(/\r?\n/).map(x=>x.trim()).filter(x=>x.length>=15).map(line=>{const found=matchedSkills.filter(k=>DICT[k].some(t=>hasTerm(normalize(line),t)));const relevant=matchedKeywords.filter(t=>hasTerm(normalize(line),t));return {text:line.slice(0,380),skills:found,keywords:relevant,weight:3*found.length+relevant.length};}).filter(x=>x.weight>0).sort((a,b)=>b.weight-a.weight).slice(0,6).map(({text,skills,keywords})=>({text,skills,keywords}));
const requirementLines=meaningful.flatMap(x=>x.length>450?x.split(/(?<=[.!?])\s+/):[x]).filter(x=>/\b(?:\d+\s*(?:\+|[-–]\s*\d+)?\s*(?:years?|yrs?)|bachelor|master.s degree|phd|degree|certification|work authorization|visa sponsorship|security clearance|notice period|on.site|relocat|shift)\b/i.test(x)).map(x=>x.slice(0,400)).slice(0,10);
const suggestions=[];
if(matchedSkills.length)suggestions.push({title:"Prioritize relevant experience and projects",detail:"Move existing work demonstrating "+matchedSkills.slice(0,6).join(", ")+" higher in your resume. Use the evidence excerpts below to decide which bullets to emphasize."});
if(missingSkills.length)suggestions.push({title:"Check missing skill mentions",detail:"Review "+missingSkills.slice(0,10).join(", ")+". Add the job description’s wording only if you genuinely have the skill and can demonstrate it; otherwise treat it as a learning gap."});
if(missingKeywords.length)suggestions.push({title:"Align terminology where accurate",detail:"Review these JD terms: "+missingKeywords.slice(0,10).join(", ")+". Use them only where they describe your real responsibilities, projects or results. Avoid keyword stuffing."});
if(requirementLines.length)suggestions.push({title:"Verify non-keyword requirements",detail:"Check the experience, education, certifications or work conditions quoted below separately. A text match does not verify eligibility."});
suggestions.push({title:"Strengthen evidence without inventing facts",detail:"For the most relevant bullets, clarify the problem, your implementation and the actual outcome. Keep existing verified metrics, dates and qualifications; do not manufacture numbers or projects."});
return {score,skillCoverage,keywordCoverage,matchedSkills,missingSkills,matchedKeywords,missingKeywords,evidence,requirementLines,suggestions};}
