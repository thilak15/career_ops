import fs from 'fs';

const template = fs.readFileSync('templates/cv-template.html', 'utf8');

const baseData = {
  LANG: 'en',
  PAGE_WIDTH: '800px',
  NAME: 'Thilak Daggula',
  EMAIL: 'thilakdaggula@gmail.com',
  LINKEDIN_URL: 'https://www.linkedin.com/in/daggula-thilak/',
  LINKEDIN_DISPLAY: 'linkedin.com/in/daggula-thilak',
  PORTFOLIO_URL: 'https://github.com/thilak15',
  PORTFOLIO_DISPLAY: 'github.com/thilak15',
  LOCATION: 'Dallas, TX',
  SECTION_SUMMARY: 'PROFESSIONAL SUMMARY',
  SECTION_COMPETENCIES: 'CORE COMPETENCIES',
  SECTION_EXPERIENCE: 'WORK EXPERIENCE',
  SECTION_PROJECTS: 'PROJECTS',
  SECTION_EDUCATION: 'EDUCATION',
  SECTION_CERTIFICATIONS: '',
  SECTION_SKILLS: 'SKILLS',
  CERTIFICATIONS: '',
  COMPETENCIES: `
    <span class="competency-tag">AI Platform Architecture</span>
    <span class="competency-tag">LLM Orchestration (LangGraph, LangChain)</span>
    <span class="competency-tag">Observability (LangSmith)</span>
    <span class="competency-tag">FastAPI & Microservices</span>
    <span class="competency-tag">Data Engineering (Snowflake, S3)</span>
    <span class="competency-tag">Kubernetes & Docker</span>
  `,
  EXPERIENCE: `
    <div class="job">
      <div class="job-header">
        <span class="job-company">Cisco Systems</span>
        <span class="job-period">October 2024 – Present</span>
      </div>
      <div class="job-role">Data Engineer (Remote)</div>
      <div class="job-location">Texas, USA</div>
      <ul>
        <li>Architected a multi-agent AI system using LangGraph and LangChain to orchestrate autonomous web research, pitch generation, and data synthesis.</li>
        <li>Engineered a provider-agnostic LLM abstraction layer supporting Azure OpenAI and Cisco Circuit models, implementing LangSmith-compatible observability for real-time workflow tracing, checkpointing, and seamless model swapping.</li>
        <li>Deployed a highly scalable, containerized AI platform utilizing FastAPI microservices, PostgreSQL, Redis, and Docker Compose, managing CI/CD deployments via GitHub Actions to ensure operational reliability and TLS-secured endpoints.</li>
        <li>Developed an end-to-end LLM data pipeline integrating S&P Capital IQ with Snowflake to automate the ingestion and analysis of SEC filings.</li>
      </ul>
    </div>
  `,
  PROJECTS: `
    <div class="project">
      <div class="project-title">Brew <span class="project-badge">Google ADK, Gemini LLM</span></div>
      <div class="project-desc">Built a real-time agentic AI drive-thru barista using Google ADK and Gemini LLM on GCP (Cloud Run + Firestore). Implemented voice-driven ordering with WebSockets. Case study: <a href="https://github.com/thilak15/Brew">github.com/thilak15/Brew</a></div>
    </div>
    <div class="project">
      <div class="project-title">Taste Genome <span class="project-badge">FastAPI, Neo4j, Gemini 1.5 Pro</span></div>
      <div class="project-desc">AI-powered culinary intelligence platform using LangGraph and Gemini 1.5 Pro (multimodal). Built with FastAPI, Neo4j, Redis, and Docker. Case study: <a href="https://github.com/thilak15/TasteGenome">github.com/thilak15/TasteGenome</a></div>
    </div>
  `,
  EDUCATION: `
    <div class="edu-item">
      <div class="edu-header">
        <span class="edu-title">Master’s in Computer and Information Sciences</span>
        <span class="edu-year">GPA: 3.76 / 4.0</span>
      </div>
      <div class="edu-org">University of Florida — Gainesville, FL</div>
    </div>
  `,
  SKILLS: `
    <div class="skills-grid">
      <div class="skill-category">Programming: <span class="skill-item">Python, SQL, Go, Rust (Learning), Shell Scripting</span></div>
      <div class="skill-category">Generative AI: <span class="skill-item">LangChain, LangGraph, Azure OpenAI, RAG, LangSmith</span></div>
      <div class="skill-category">MLOps & Cloud: <span class="skill-item">AWS, Azure, GCP, Docker, Kubernetes, FastAPI</span></div>
    </div>
  `
};

const summaries = {
  '004': 'AI Platform Engineer & Architect specializing in agentic workflows, LLM orchestration, and scalable inference infrastructure. Built enterprise data pipelines at Cisco, then architected the multi-agent systems and model-agnostic abstraction layers that sit on top of them. Experienced in end-to-end LLM observability (LangSmith), experimentation frameworks, and API deployments (FastAPI, Redis) handling enterprise scale.',
  '005': 'Solutions Architect & AI Engineer specializing in high-performance API portals and agentic AI products. Built enterprise full-stack AI applications like Brew (voice-driven real-time barista) and TasteGenome (multimodal AI backend with FastAPI/Neo4j). Proven track record deploying containerized microservices and highly scalable frontends capable of driving seamless, reliable conversational experiences.'
};

for (const id of ['004', '005']) {
  let html = template;
  const data = { ...baseData, SUMMARY_TEXT: summaries[id] };
  for (const [key, value] of Object.entries(data)) {
    html = html.replace(new RegExp('{{' + key + '}}', 'g'), value);
  }
  fs.writeFileSync('reports/temp-' + id + '.html', html);
}
