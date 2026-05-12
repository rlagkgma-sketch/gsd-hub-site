exports.handler = async (event) => {
  const jsonHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };

  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        ...jsonHeaders,
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, X-Admin-Code",
        "Access-Control-Allow-Methods": "POST, OPTIONS"
      },
      body: ""
    };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: jsonHeaders,
      body: JSON.stringify({ error: "POST 요청만 허용됩니다." })
    };
  }

  const expectedAdminCode = process.env.ADMIN_CODE || "13119gkgma@";
  const receivedAdminCode =
    event.headers["x-admin-code"] ||
    event.headers["X-Admin-Code"] ||
    "";

  if (receivedAdminCode !== expectedAdminCode) {
    return {
      statusCode: 401,
      headers: jsonHeaders,
      body: JSON.stringify({ error: "관리자 인증 실패" })
    };
  }

  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || "main";
  const manifestPath = process.env.GITHUB_MANIFEST_PATH || "manifest.json";

  if (!token || !owner || !repo) {
    return {
      statusCode: 500,
      headers: jsonHeaders,
      body: JSON.stringify({
        error: "Netlify 환경변수 GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO가 필요합니다."
      })
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch (error) {
    return {
      statusCode: 400,
      headers: jsonHeaders,
      body: JSON.stringify({ error: "요청 JSON을 읽을 수 없습니다." })
    };
  }

  const manifest = payload.manifest;
  if (!manifest || !Array.isArray(manifest.builds)) {
    return {
      statusCode: 400,
      headers: jsonHeaders,
      body: JSON.stringify({ error: "manifest.builds 배열이 필요합니다." })
    };
  }

  const normalizedManifest = {
    site: manifest.site && typeof manifest.site === "object" ? manifest.site : {},
    builds: manifest.builds
  };

  const content = JSON.stringify(normalizedManifest, null, 2) + "\n";
  const encodedContent = Buffer.from(content, "utf8").toString("base64");
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${manifestPath.split("/").map(encodeURIComponent).join("/")}`;

  const githubHeaders = {
    "Authorization": `Bearer ${token}`,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "gsd-hub-admin"
  };

  let currentSha;
  try {
    const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, {
      method: "GET",
      headers: githubHeaders
    });

    if (getRes.ok) {
      const currentFile = await getRes.json();
      currentSha = currentFile.sha;
    } else if (getRes.status !== 404) {
      const errorText = await getRes.text();
      return {
        statusCode: getRes.status,
        headers: jsonHeaders,
        body: JSON.stringify({ error: `GitHub manifest 조회 실패: ${errorText}` })
      };
    }
  } catch (error) {
    return {
      statusCode: 502,
      headers: jsonHeaders,
      body: JSON.stringify({ error: `GitHub manifest 조회 요청 실패: ${error.message}` })
    };
  }

  const commitMessage =
    typeof payload.message === "string" && payload.message.trim()
      ? payload.message.trim()
      : "Update manifest.json from GSD Hub admin";

  const body = {
    message: commitMessage,
    content: encodedContent,
    branch
  };
  if (currentSha) body.sha = currentSha;

  try {
    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers: {
        ...githubHeaders,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    const resultText = await putRes.text();
    let result;
    try {
      result = JSON.parse(resultText);
    } catch (_) {
      result = { raw: resultText };
    }

    if (!putRes.ok) {
      return {
        statusCode: putRes.status,
        headers: jsonHeaders,
        body: JSON.stringify({
          error: result.message || "GitHub manifest 저장 실패",
          detail: result
        })
      };
    }

    return {
      statusCode: 200,
      headers: jsonHeaders,
      body: JSON.stringify({
        ok: true,
        path: result.content && result.content.path,
        commitSha: result.commit && result.commit.sha,
        htmlUrl: result.content && result.content.html_url
      })
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: jsonHeaders,
      body: JSON.stringify({ error: `GitHub 저장 요청 실패: ${error.message}` })
    };
  }
};
