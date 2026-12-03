// Deterministic visitor-specific ranking; no network or owner profile.
const SKILLS = {
  "Python": [
    "python"
  ],
  "Java": [
    "java"
  ],
  "JavaScript": [
    "javascript",
    "js"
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
    "sql",
    "mysql",
    "postgresql",
    "sqlite"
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
    "git",
    "github"
  ],
  "Linux": [
    "linux",
    "unix"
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
    "continuous integration"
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
    "computer vision",
    "opencv"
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
    "vector database",
    "vector databases",
    "faiss",
    "chromadb",
    "pgvector"
  ],
  "Data analysis": [
    "data analysis",
    "data analytics"
  ],
  "Data engineering": [
    "data engineering",
    "etl"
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
  ]
};
const STOP = new Set(["a","an","the","and","or","of","to","in","on","at","for","from","with","by","as","is","are","was","were","be","been","being","that","this","these","those","it","its","we","our","you","your","they","their","he","she","them","all","any","can","could","would","should","will","may","must","have","has","had","do","does","did","not","no","more","most","very","other","such","also","using","use","used","work","working","role","roles","job","jobs","position","positions","company","candidate","candidates","looking","hiring","apply","application","applicants","experience","experienced","year","years","skills","skill","required","requirements","requirement","qualification","qualifications","responsibilities","responsibility","ability","strong","good","excellent","knowledge","understanding","familiar","familiarity","preferred","desirable","related","field","degree","bachelor","bachelors","master","masters","team","teams","environment","including","include","based","location","locations","opportunity","opportunities","support","high","well","new","help","provide","development","develop","design","engineer","engineering","manager","senior","junior","lead","associate","specialist","professional","india","indeed","com","naukri","linkedin","fresher","freshers","entry","level","full","time","part","remote","hybrid","onsite","unknown","page","title","education","project","projects","university","college","contact","email","phone","resume","curriculum","vitae","about"]);
function norm(s){return String(s??"").normalize("NFKC").toLowerCase().replace(/[‐‑‒–—]/g,"-").replace(/\bgen[\s-]?ai\b/g,"generative ai").replace(/\bllms?\b/g,"large language model").replace(/\bretrieval[- ]augmented generation\b/g,"rag").replace(/\bml\b/g,"machine learning").replace(/\bai\b/g,"artificial intelligence").replace(/\bpowerbi\b/g,"power bi");}

function terms(s){return [...new Set((norm(s).replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/g," ").match(/c\+\+|c#|\.net|[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*/g)||[]).filter(w=>w.length>1&&!STOP.has(w)))];}

function skills(s){const raw=String(s??"").normalize("NFKC").toLowerCase();return Object.entries(SKILLS).filter(([,a])=>a.some(x=>new RegExp("(^|[^a-z0-9])"+x.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"(?=$|[^a-z0-9])","i").test(raw))).map(([k])=>k);}

function linkKey(value){const s=String(value??"").trim();if(!/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(s)||/[\s\\]/.test(s))return "";const [url,query=""]=s.split("#")[0].split("?");const kept=query.split("&").filter(x=>x&&!/^(utm_[^=]*|ref|trk|trackingId)=/i.test(x));return url+(kept.length?"?"+kept.join("&"):"");}

export function rankJobs(resume,jobs){const rt=new Set(terms(resume)),rs=new Set(skills(resume));if(rt.size<8)throw Error("Not enough readable resume text. Upload a text-based PDF or paste a fuller resume.");const docs=[],seen=new Set();let excluded=0;for(const job of jobs){const title=String(job.title??"").trim(),desc=String(job.description??"").trim(),key=linkKey(job.url);if(!key||seen.has(key)||!title||desc.length<60||/^(unknown role|unknown|not found|just a moment|access denied|verify|sign in|login|careers\s*\||error|https?:\/\/|403|404)/i.test(title)||/^(access denied|you don't have permission|verify (that )?you are human|just a moment|not found|page not found|enable javascript|captcha|sign in to continue)/i.test(desc)){excluded++;continue;}const tt=terms(title),dt=terms(desc);if(!dt.length){excluded++;continue;}seen.add(key);docs.push({job,tt,dt,ss:skills(title+" "+desc)});}
const df=new Map();for(const d of docs)for(const w of new Set([...d.tt,...d.dt]))df.set(w,(df.get(w)||0)+1);const weight=w=>1+Math.log((docs.length+1)/((df.get(w)||0)+1));const coverage=ws=>{const den=ws.reduce((s,w)=>s+weight(w),0);return den?ws.filter(w=>rt.has(w)).reduce((s,w)=>s+weight(w),0)/den:0;};
const results=[];for(const d of docs){const matchedSkills=d.ss.filter(s=>rs.has(s)),missingSkills=d.ss.filter(s=>!rs.has(s));const matchedTerms=[...new Set([...d.tt,...d.dt])].filter(w=>rt.has(w)).sort((a,b)=>weight(b)-weight(a));const t=coverage(d.tt),v=coverage(d.dt);const score=Math.round(100*(d.ss.length?0.45*matchedSkills.length/d.ss.length+0.25*t+0.30*v:0.45*t+0.55*v));if(score>=15&&(matchedTerms.length>=2||matchedSkills.length))results.push({job:d.job,score,matchedSkills,missingSkills,matchedTerms:matchedTerms.slice(0,10)});}
results.sort((a,b)=>b.score-a.score||b.matchedSkills.length-a.matchedSkills.length||String(b.job.discovered_at??"").localeCompare(String(a.job.discovered_at??"")));return {results,scanned:jobs.length,usable:docs.length,excluded,resumeSkills:[...rs]};}
