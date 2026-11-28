import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * Cloudflare Edge Video Proxy
 * Acts as middleware between the browser and streaming providers
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const targetUrl = searchParams.get('url');
  const referer = searchParams.get('referer');

  if (!targetUrl) {
    return new NextResponse('Missing URL', { status: 400, headers: CORS_HEADERS });
  }

  try {
    const urlObj = new URL(targetUrl);
    let refererOrigin = urlObj.origin;
    let finalReferer = referer || `${urlObj.origin}/`;

    if (referer) {
      try {
        const refUrl = new URL(referer.startsWith('http') ? referer : `https://${referer}`);
        refererOrigin = refUrl.origin;
        finalReferer = refUrl.toString();
      } catch {
        refererOrigin = urlObj.origin;
        finalReferer = `${urlObj.origin}/`;
      }
    }

    const headers = new Headers({
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Referer: finalReferer,
      Origin: refererOrigin,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    });

    const range = request.headers.get('range');
    if (range) {
      headers.set('Range', range);
    }

    const response = await fetch(targetUrl, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });

    const contentType = response.headers.get('content-type') || '';
    if (
      contentType.includes('mpegurl') ||
      contentType.includes('application/vnd.apple.mpegurl') ||
      targetUrl.includes('.m3u8')
    ) {
      const manifestText = await response.text();
      const rewrittenManifest = rewriteManifest(manifestText, targetUrl, finalReferer);

      return new NextResponse(rewrittenManifest, {
        status: response.status,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'public, max-age=30',
        },
      });
    }

    const responseHeaders = new Headers(response.headers);
    Object.entries(CORS_HEADERS).forEach(([k, v]) => responseHeaders.set(k, v));
    responseHeaders.delete('content-encoding');

    return new NextResponse(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (error: any) {
    console.error('[EDGE PROXY ERROR]', error);
    return new NextResponse(`Proxy Error: ${error.message}`, {
      status: 502,
      headers: CORS_HEADERS,
    });
  }
}

function rewriteManifest(content: string, originalUrl: string, referer: string): string {
  const urlObj = new URL(originalUrl);
  const baseUrl = originalUrl.substring(0, originalUrl.lastIndexOf('/') + 1);
  const origin = urlObj.origin;
  const proxyPrefix = `/api/streaming/proxy?referer=${encodeURIComponent(referer)}&url=`;

  return content
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line
          .replace(/URI=(['"])([^'"]+)(['"])/g, (_m, quote, p2, endQuote) => {
            const absoluteUrl = resolveUrl(p2, baseUrl, origin);
            return `URI=${quote}${proxyPrefix}${encodeURIComponent(absoluteUrl)}${endQuote}`;
          })
          .replace(/URI=([^'",\s]+)/g, (match, p1) => {
            if (match.includes('URI="') || match.includes("URI='")) return match;
            const absoluteUrl = resolveUrl(p1, baseUrl, origin);
            return `URI="${proxyPrefix}${encodeURIComponent(absoluteUrl)}"`;
          });
      }

      const absoluteUrl = resolveUrl(trimmed, baseUrl, origin);
      return `${proxyPrefix}${encodeURIComponent(absoluteUrl)}`;
    })
    .join('\n');
}

function resolveUrl(url: string, baseUrl: string, origin: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return `https:${url}`;
  if (url.startsWith('/')) return `${origin}${url}`;
  return `${baseUrl}${url}`;
}
