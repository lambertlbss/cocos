"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FigmaClient = exports.CancelledError = void 0;
exports.roundtripFilePath = roundtripFilePath;
exports.imageFillPath = imageFillPath;
exports.clampImageScale = clampImageScale;
exports.renderedImagePath = renderedImagePath;
exports.imageFillUrlsFromResponse = imageFillUrlsFromResponse;
const https_1 = require("https");
const url_1 = require("url");
const diagnostics_1 = require("../diagnostics");
const API_BASE = 'https://api.figma.com';
const MAX_RESPONSE_BYTES = 200 * 1024 * 1024;
function roundtripFilePath(fileKey) {
    const query = new URLSearchParams({ geometry: 'paths', plugin_data: 'shared' });
    return `/v1/files/${encodeURIComponent(fileKey)}?${query.toString()}`;
}
function imageFillPath(fileKey) {
    return `/v1/files/${encodeURIComponent(fileKey)}/images`;
}
function clampImageScale(scale) {
    return Math.max(0.25, Math.min(4, scale));
}
function renderedImagePath(fileKey, nodeIds, format, scale, useAbsoluteBounds = true) {
    const query = new URLSearchParams({
        ids: nodeIds.join(','),
        format,
        use_absolute_bounds: String(useAbsoluteBounds),
    });
    if (format === 'png') {
        query.set('scale', String(clampImageScale(scale)));
    }
    return `/v1/images/${encodeURIComponent(fileKey)}?${query.toString()}`;
}
function imageFillUrlsFromResponse(payload) {
    var _a, _b, _c;
    return (_c = (_b = (_a = payload.meta) === null || _a === void 0 ? void 0 : _a.images) !== null && _b !== void 0 ? _b : payload.images) !== null && _c !== void 0 ? _c : {};
}
class CancelledError extends Error {
    constructor() {
        super('操作已取消。');
        this.name = 'CancelledError';
    }
}
exports.CancelledError = CancelledError;
function requestOnce(url, options, redirects = 0) {
    return new Promise((resolve, reject) => {
        var _a, _b, _c, _d, _e;
        if ((_a = options.signal) === null || _a === void 0 ? void 0 : _a.aborted) {
            reject(new CancelledError());
            return;
        }
        const target = new url_1.URL(url);
        const trace = (0, diagnostics_1.diagnosticStart)('HTTP', {
            operation: (_b = options.diagnosticLabel) !== null && _b !== void 0 ? _b : 'Figma 请求',
            host: target.hostname,
            timeoutMs: (_c = options.timeoutMs) !== null && _c !== void 0 ? _c : 30000,
            redirects,
        });
        let length = 0;
        let totalBytes = null;
        let lastDataAt = Date.now();
        let progressTimer;
        const transferStats = () => ({
            receivedBytes: length,
            totalBytes,
            percent: totalBytes && totalBytes > 0
                ? Math.round(length / totalBytes * 1000) / 10
                : null,
            noDataForMs: Date.now() - lastDataAt,
        });
        const stopProgress = () => {
            if (progressTimer !== undefined)
                clearInterval(progressTimer);
            progressTimer = undefined;
        };
        const req = (0, https_1.request)({
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port || undefined,
            path: `${target.pathname}${target.search}`,
            method: 'GET',
            headers: {
                'User-Agent': 'figma-importer-cocos/1.0',
                Accept: 'application/json, image/*, */*',
                ...options.headers,
            },
        }, (response) => {
            var _a;
            const status = (_a = response.statusCode) !== null && _a !== void 0 ? _a : 0;
            const contentLength = response.headers['content-length'];
            const parsedLength = typeof contentLength === 'string' && /^\d+$/.test(contentLength)
                ? Number(contentLength) : NaN;
            totalBytes = Number.isSafeInteger(parsedLength) && parsedLength >= 0 ? parsedLength : null;
            lastDataAt = Date.now();
            trace.event('收到响应头', {
                status,
                retryAfter: response.headers['retry-after'],
                contentType: response.headers['content-type'],
                contentEncoding: response.headers['content-encoding'],
                totalBytes,
            });
            response.on('aborted', () => {
                stopProgress();
                trace.event('响应中断', transferStats());
            });
            response.on('close', () => {
                stopProgress();
                if (!response.complete)
                    trace.event('响应提前关闭', transferStats());
            });
            const location = response.headers.location;
            if (status >= 300 && status < 400 && location) {
                response.resume();
                if (redirects >= 5) {
                    trace.event('失败：重定向次数过多');
                    reject(new Error('下载重定向次数过多。'));
                    return;
                }
                trace.done({ status, redirected: true });
                resolve(requestOnce(new url_1.URL(location, target).toString(), options, redirects + 1));
                return;
            }
            const chunks = [];
            // Heartbeats also report a stalled body with no data events. They
            // never abort/retry requests and are removed on every close path.
            progressTimer = setInterval(() => trace.event('接收进度', transferStats()), 5000);
            progressTimer.unref();
            response.on('data', (chunk) => {
                const firstChunk = length === 0;
                length += chunk.length;
                lastDataAt = Date.now();
                if (firstChunk)
                    trace.event('收到首段内容', transferStats());
                if (totalBytes !== null && length >= totalBytes) {
                    trace.event('已收到声明大小，等待响应结束', transferStats());
                }
                if (length > MAX_RESPONSE_BYTES) {
                    req.destroy(new Error('响应超过 200 MB 安全上限。'));
                    return;
                }
                chunks.push(chunk);
            });
            response.on('end', () => {
                stopProgress();
                trace.done({ status, bytes: length, ...transferStats() });
                resolve({
                    status,
                    headers: response.headers,
                    body: Buffer.concat(chunks),
                });
            });
        });
        const abort = () => req.destroy(new CancelledError());
        (_d = options.signal) === null || _d === void 0 ? void 0 : _d.addEventListener('abort', abort, { once: true });
        req.setTimeout((_e = options.timeoutMs) !== null && _e !== void 0 ? _e : 30000, () => {
            trace.event('连接无数据超时', transferStats());
            req.destroy(new Error('请求超时。'));
        });
        req.on('error', (error) => {
            var _a;
            stopProgress();
            trace.event('请求错误时接收状态', transferStats());
            trace.fail(error);
            (_a = options.signal) === null || _a === void 0 ? void 0 : _a.removeEventListener('abort', abort);
            reject(error);
        });
        req.on('close', () => {
            var _a;
            stopProgress();
            (_a = options.signal) === null || _a === void 0 ? void 0 : _a.removeEventListener('abort', abort);
        });
        req.end();
    });
}
function errorMessage(body, status) {
    var _a;
    try {
        const value = JSON.parse(body.toString('utf8'));
        return value.err || value.message || `Figma API 请求失败 (${(_a = value.status) !== null && _a !== void 0 ? _a : status})`;
    }
    catch {
        return `Figma API 请求失败 (${status})`;
    }
}
async function requestWithRetry(url, options = {}) {
    var _a, _b, _c, _d;
    const retries = (_a = options.retries) !== null && _a !== void 0 ? _a : 3;
    let attempt = 0;
    const trace = (0, diagnostics_1.diagnosticStart)((_b = options.diagnosticLabel) !== null && _b !== void 0 ? _b : 'Figma 请求', { maxAttempts: retries + 1 });
    while (true) {
        if ((_c = options.signal) === null || _c === void 0 ? void 0 : _c.aborted) {
            trace.fail(new CancelledError());
            throw new CancelledError();
        }
        try {
            trace.event('尝试', { attempt: attempt + 1 });
            const response = await requestOnce(url, options);
            if (response.status >= 200 && response.status < 300) {
                trace.done({ status: response.status, bytes: response.body.length });
                return response;
            }
            const retryable = response.status === 429 || response.status >= 500;
            if (!retryable || attempt >= retries) {
                throw new Error(errorMessage(response.body, response.status));
            }
            const retryAfter = Number(response.headers['retry-after']);
            const delay = Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter * 1000, 15000)
                : Math.min(750 * (2 ** attempt), 8000);
            trace.event('等待重试', { status: response.status, nextAttempt: attempt + 2, delayMs: delay });
            await new Promise((resolve, reject) => {
                var _a;
                const timer = setTimeout(resolve, delay);
                (_a = options.signal) === null || _a === void 0 ? void 0 : _a.addEventListener('abort', () => {
                    clearTimeout(timer);
                    reject(new CancelledError());
                }, { once: true });
            });
            attempt += 1;
        }
        catch (error) {
            trace.event('尝试失败', { attempt: attempt + 1 });
            if (error instanceof CancelledError || ((_d = options.signal) === null || _d === void 0 ? void 0 : _d.aborted)) {
                trace.fail(error);
                throw new CancelledError();
            }
            if (attempt >= retries) {
                trace.fail(error);
                throw error;
            }
            trace.event('等待重试', { nextAttempt: attempt + 2, delayMs: Math.min(750 * (2 ** attempt), 8000) });
            await new Promise((resolve) => setTimeout(resolve, Math.min(750 * (2 ** attempt), 8000)));
            attempt += 1;
        }
    }
}
class FigmaClient {
    constructor(token, signal) {
        this.token = token;
        this.signal = signal;
    }
    async json(path) {
        const response = await requestWithRetry(`${API_BASE}${path}`, {
            signal: this.signal,
            headers: { 'X-Figma-Token': this.token },
            diagnosticLabel: `Figma API ${path.split('?')[0]}`,
        });
        try {
            return JSON.parse(response.body.toString('utf8'));
        }
        catch {
            throw new Error('Figma API 返回了无效 JSON。');
        }
    }
    async verify() {
        return this.json('/v1/me');
    }
    async getFile(fileKey) {
        return this.json(`/v1/files/${encodeURIComponent(fileKey)}?geometry=paths&plugin_data=shared`);
    }
    /** Round-trip always reads the complete current file and explicitly requests shared plugin data. */
    async getRoundtripFile(fileKey) {
        return this.json(roundtripFilePath(fileKey));
    }
    async getNode(fileKey, nodeId) {
        const ids = encodeURIComponent(nodeId);
        return this.json(`/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${ids}&geometry=paths&plugin_data=shared`);
    }
    /** Read only the selected copy and all of its descendants, including cross-plugin metadata. */
    async optimizationFrame(fileKey, nodeId) {
        var _a, _b;
        const query = new URLSearchParams({ ids: nodeId, geometry: 'paths', plugin_data: 'shared' });
        const payload = await this.json(`/v1/files/${encodeURIComponent(fileKey)}/nodes?${query}`);
        const frame = (_b = (_a = payload.nodes) === null || _a === void 0 ? void 0 : _a[nodeId]) === null || _b === void 0 ? void 0 : _b.document;
        if (!frame || frame.id !== nodeId || frame.type !== 'FRAME')
            throw new Error('请复制并粘贴单个界面根 Frame 的链接。');
        return frame;
    }
    /** Published component metadata identifies its actual source file and node. */
    async getComponent(key) {
        return this.json(`/v1/components/${encodeURIComponent(key)}`);
    }
    async getImageUrls(fileKey, nodeIds, format, scale, useAbsoluteBounds = true, nodeNames = {}) {
        var _a;
        const result = {};
        for (let index = 0; index < nodeIds.length; index += 100) {
            const batch = nodeIds.slice(index, index + 100);
            const payload = await (0, diagnostics_1.diagnosticTask)('Figma 图片导出批次', {
                batch: index / 100 + 1,
                batches: Math.ceil(nodeIds.length / 100),
                count: batch.length,
                scale, useAbsoluteBounds,
                nodes: batch.map((id) => ({ id, name: nodeNames[id] })),
            }, () => this.json(renderedImagePath(fileKey, batch, format, scale, useAbsoluteBounds)));
            Object.assign(result, (_a = payload.images) !== null && _a !== void 0 ? _a : {});
        }
        return result;
    }
    /** Resolve IMAGE paint imageRef values to their original temporary download URLs. */
    async getImageFillUrls(fileKey) {
        const payload = await this.json(imageFillPath(fileKey));
        return imageFillUrlsFromResponse(payload);
    }
    async download(url, nodeLabel = '未指定节点') {
        const response = await requestWithRetry(url, {
            signal: this.signal,
            headers: { Accept: 'image/*,*/*' },
            retries: 2,
            timeoutMs: 45000,
            diagnosticLabel: `图片下载 ${nodeLabel}`,
        });
        return response.body;
    }
}
exports.FigmaClient = FigmaClient;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiY2xpZW50LmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL2ZpZ21hL2NsaWVudC50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOzs7QUFPQSw4Q0FHQztBQUVELHNDQUVDO0FBRUQsMENBRUM7QUFFRCw4Q0FnQkM7QUFPRCw4REFFQztBQTdDRCxpQ0FBZ0Q7QUFDaEQsNkJBQTBCO0FBQzFCLGdEQUFpRTtBQUVqRSxNQUFNLFFBQVEsR0FBRyx1QkFBdUIsQ0FBQztBQUN6QyxNQUFNLGtCQUFrQixHQUFHLEdBQUcsR0FBRyxJQUFJLEdBQUcsSUFBSSxDQUFDO0FBRTdDLFNBQWdCLGlCQUFpQixDQUFDLE9BQWU7SUFDN0MsTUFBTSxLQUFLLEdBQUcsSUFBSSxlQUFlLENBQUMsRUFBRSxRQUFRLEVBQUUsT0FBTyxFQUFFLFdBQVcsRUFBRSxRQUFRLEVBQUUsQ0FBQyxDQUFDO0lBQ2hGLE9BQU8sYUFBYSxrQkFBa0IsQ0FBQyxPQUFPLENBQUMsSUFBSSxLQUFLLENBQUMsUUFBUSxFQUFFLEVBQUUsQ0FBQztBQUMxRSxDQUFDO0FBRUQsU0FBZ0IsYUFBYSxDQUFDLE9BQWU7SUFDekMsT0FBTyxhQUFhLGtCQUFrQixDQUFDLE9BQU8sQ0FBQyxTQUFTLENBQUM7QUFDN0QsQ0FBQztBQUVELFNBQWdCLGVBQWUsQ0FBQyxLQUFhO0lBQ3pDLE9BQU8sSUFBSSxDQUFDLEdBQUcsQ0FBQyxJQUFJLEVBQUUsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsS0FBSyxDQUFDLENBQUMsQ0FBQztBQUM5QyxDQUFDO0FBRUQsU0FBZ0IsaUJBQWlCLENBQzdCLE9BQWUsRUFDZixPQUFpQixFQUNqQixNQUFxQixFQUNyQixLQUFhLEVBQ2IsaUJBQWlCLEdBQUcsSUFBSTtJQUV4QixNQUFNLEtBQUssR0FBRyxJQUFJLGVBQWUsQ0FBQztRQUM5QixHQUFHLEVBQUUsT0FBTyxDQUFDLElBQUksQ0FBQyxHQUFHLENBQUM7UUFDdEIsTUFBTTtRQUNOLG1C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QyxPQUFlO1FBQ2xDLE1BQU0sT0FBTyxHQUFHLE1BQU0sSUFBSSxDQUFDLElBQUksQ0FDM0IsYUFBYSxDQUFDLE9BQU8sQ0FBQyxDQUN6QixDQUFDO1FBQ0YsT0FBTyx5QkFBeUIsQ0FBQyxPQUFPLENBQUMsQ0FBQztJQUM5QyxDQUFDO0lBRUQsS0FBSyxDQUFDLFFBQVEsQ0FBQyxHQUFXLEVBQUUsU0FBUyxHQUFHLE9BQU87UUFDM0MsTUFBTSxRQUFRLEdBQUcsTUFBTSxnQkFBZ0IsQ0FBQyxHQUFHLEVBQUU7WUFDekMsTUFBTSxFQUFFLElBQUksQ0FBQyxNQUFNO1lBQ25CLE9BQU8sRUFBRSxFQUFFLE1BQU0sRUFBRSxhQUFhLEVBQUU7WUFDbEMsT0FBTyxFQUFFLENBQUM7WUFDVixTQUFTLEVBQUUsS0FBTTtZQUNqQixlQUFlLEVBQUUsUUFBUSxTQUFTLEVBQUU7U0FDdkMsQ0FBQyxDQUFDO1FBQ0gsT0FBTyxRQUFRLENBQUMsSUFBSSxDQUFDO0lBQ3pCLENBQUM7Q0FDSjtBQWhHRCxrQ0FnR0MiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyByZXF1ZXN0IGFzIGh0dHBzUmVxdWVzdCB9IGZyb20gJ2h0dHBzJztcclxuaW1wb3J0IHsgVVJMIH0gZnJvbSAndXJsJztcclxuaW1wb3J0IHsgZGlhZ25vc3RpY1N0YXJ0LCBkaWFnbm9zdGljVGFzayB9IGZyb20gJy4uL2RpYWdub3N0aWNzJztcclxuXHJcbmNvbnN0IEFQSV9CQVNFID0gJ2h0dHBzOi8vYXBpLmZpZ21hLmNvbSc7XHJcbmNvbnN0IE1BWF9SRVNQT05TRV9CWVRFUyA9IDIwMCAqIDEwMjQgKiAxMDI0O1xyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJvdW5kdHJpcEZpbGVQYXRoKGZpbGVLZXk6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICBjb25zdCBxdWVyeSA9IG5ldyBVUkxTZWFyY2hQYXJhbXMoeyBnZW9tZXRyeTogJ3BhdGhzJywgcGx1Z2luX2RhdGE6ICdzaGFyZWQnIH0pO1xyXG4gICAgcmV0dXJuIGAvdjEvZmlsZXMvJHtlbmNvZGVVUklDb21wb25lbnQoZmlsZUtleSl9PyR7cXVlcnkudG9TdHJpbmcoKX1gO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaW1hZ2VGaWxsUGF0aChmaWxlS2V5OiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIGAvdjEvZmlsZXMvJHtlbmNvZGVVUklDb21wb25lbnQoZmlsZUtleSl9L2ltYWdlc2A7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjbGFtcEltYWdlU2NhbGUoc2NhbGU6IG51bWJlcik6IG51bWJlciB7XHJcbiAgICByZXR1cm4gTWF0aC5tYXgoMC4yNSwgTWF0aC5taW4oNCwgc2NhbGUpKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlbmRlcmVkSW1hZ2VQYXRoKFxyXG4gICAgZmlsZUtleTogc3RyaW5nLFxyXG4gICAgbm9kZUlkczogc3RyaW5nW10sXHJcbiAgICBmb3JtYXQ6ICdwbmcnIHwgJ3N2ZycsXHJcbiAgICBzY2FsZTogbnVtYmVyLFxyXG4gICAgdXNlQWJzb2x1dGVCb3VuZHMgPSB0cnVlLFxyXG4pOiBzdHJpbmcge1xyXG4gICAgY29uc3QgcXVlcnkgPSBuZXcgVVJMU2VhcmNoUGFyYW1zKHtcclxuICAgICAgICBpZHM6IG5vZGVJZHMuam9pbignLCcpLFxyXG4gICAgICAgIGZvcm1hdCxcclxuICAgICAgICB1c2VfYWJzb2x1dGVfYm91bmRzOiBTdHJpbmcodXNlQWJzb2x1dGVCb3VuZHMpLFxyXG4gICAgfSk7XHJcbiAgICBpZiAoZm9ybWF0ID09PSAncG5nJykge1xyXG4gICAgICAgIHF1ZXJ5LnNldCgnc2NhbGUnLCBTdHJpbmcoY2xhbXBJbWFnZVNjYWxlKHNjYWxlKSkpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGAvdjEvaW1hZ2VzLyR7ZW5jb2RlVVJJQ29tcG9uZW50KGZpbGVLZXkpfT8ke3F1ZXJ5LnRvU3RyaW5nKCl9YDtcclxufVxyXG5cclxuaW50ZXJmYWNlIEltYWdlRmlsbFJlc3BvbnNlIHtcclxuICAgIGltYWdlcz86IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IG51bGw+O1xyXG4gICAgbWV0YT86IHsgaW1hZ2VzPzogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgbnVsbD4gfTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGltYWdlRmlsbFVybHNGcm9tUmVzcG9uc2UocGF5bG9hZDogSW1hZ2VGaWxsUmVzcG9uc2UpOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBudWxsPiB7XHJcbiAgICByZXR1cm4gcGF5bG9hZC5tZXRhPy5pbWFnZXMgPz8gcGF5bG9hZC5pbWFnZXMgPz8ge307XHJcbn1cclxuXHJcbmV4cG9ydCBjbGFzcyBDYW5jZWxsZWRFcnJvciBleHRlbmRzIEVycm9yIHtcclxuICAgIGNvbnN0cnVjdG9yKCkge1xyXG4gICAgICAgIHN1cGVyKCfmk43kvZzlt7Llj5bmtojjgIInKTtcclxuICAgICAgICB0aGlzLm5hbWUgPSAnQ2FuY2VsbGVkRXJyb3InO1xyXG4gICAgfVxyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFJlcXVlc3RPcHRpb25zIHtcclxuICAgIHNpZ25hbD86IEFib3J0U2lnbmFsO1xyXG4gICAgcmV0cmllcz86IG51bWJlcjtcclxuICAgIHRpbWVvdXRNcz86IG51bWJlcjtcclxuICAgIGhlYWRlcnM/OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+O1xyXG4gICAgZGlhZ25vc3RpY0xhYmVsPzogc3RyaW5nO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgUmF3UmVzcG9uc2Uge1xyXG4gICAgc3RhdHVzOiBudW1iZXI7XHJcbiAgICBoZWFkZXJzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBzdHJpbmdbXSB8IHVuZGVmaW5lZD47XHJcbiAgICBib2R5OiBCdWZmZXI7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlcXVlc3RPbmNlKHVybDogc3RyaW5nLCBvcHRpb25zOiBSZXF1ZXN0T3B0aW9ucywgcmVkaXJlY3RzID0gMCk6IFByb21pc2U8UmF3UmVzcG9uc2U+IHtcclxuICAgIHJldHVybiBuZXcgUHJvbWlzZSgocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XHJcbiAgICAgICAgaWYgKG9wdGlvbnMuc2lnbmFsPy5hYm9ydGVkKSB7XHJcbiAgICAgICAgICAgIHJlamVjdChuZXcgQ2FuY2VsbGVkRXJyb3IoKSk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcblxyXG4gICAgICAgIGNvbnN0IHRhcmdldCA9IG5ldyBVUkwodXJsKTtcclxuICAgICAgICBjb25zdCB0cmFjZSA9IGRpYWdub3N0aWNTdGFydCgnSFRUUCcsIHtcclxuICAgICAgICAgICAgb3BlcmF0aW9uOiBvcHRpb25zLmRpYWdub3N0aWNMYWJlbCA/PyAnRmlnbWEg6K+35rGCJyxcclxuICAgICAgICAgICAgaG9zdDogdGFyZ2V0Lmhvc3RuYW1lLFxyXG4gICAgICAgICAgICB0aW1lb3V0TXM6IG9wdGlvbnMudGltZW91dE1zID8/IDMwXzAwMCxcclxuICAgICAgICAgICAgcmVkaXJlY3RzLFxyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGxldCBsZW5ndGggPSAwO1xyXG4gICAgICAgIGxldCB0b3RhbEJ5dGVzOiBudW1iZXIgfCBudWxsID0gbnVsbDtcclxuICAgICAgICBsZXQgbGFzdERhdGFBdCA9IERhdGUubm93KCk7XHJcbiAgICAgICAgbGV0IHByb2dyZXNzVGltZXI6IFJldHVyblR5cGU8dHlwZW9mIHNldEludGVydmFsPiB8IHVuZGVmaW5lZDtcclxuICAgICAgICBjb25zdCB0cmFuc2ZlclN0YXRzID0gKCkgPT4gKHtcclxuICAgICAgICAgICAgcmVjZWl2ZWRCeXRlczogbGVuZ3RoLFxyXG4gICAgICAgICAgICB0b3RhbEJ5dGVzLFxyXG4gICAgICAgICAgICBwZXJjZW50OiB0b3RhbEJ5dGVzICYmIHRvdGFsQnl0ZXMgPiAwXHJcbiAgICAgICAgICAgICAgICA/IE1hdGgucm91bmQobGVuZ3RoIC8gdG90YWxCeXRlcyAqIDEwMDApIC8gMTBcclxuICAgICAgICAgICAgICAgIDogbnVsbCxcclxuICAgICAgICAgICAgbm9EYXRhRm9yTXM6IERhdGUubm93KCkgLSBsYXN0RGF0YUF0LFxyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGNvbnN0IHN0b3BQcm9ncmVzcyA9ICgpID0+IHtcclxuICAgICAgICAgICAgaWYgKHByb2dyZXNzVGltZXIgIT09IHVuZGVmaW5lZCkgY2xlYXJJbnRlcnZhbChwcm9ncmVzc1RpbWVyKTtcclxuICAgICAgICAgICAgcHJvZ3Jlc3NUaW1lciA9IHVuZGVmaW5lZDtcclxuICAgICAgICB9O1xyXG4gICAgICAgIGNvbnN0IHJlcSA9IGh0dHBzUmVxdWVzdCh7XHJcbiAgICAgICAgICAgIHByb3RvY29sOiB0YXJnZXQucHJvdG9jb2wsXHJcbiAgICAgICAgICAgIGhvc3RuYW1lOiB0YXJnZXQuaG9zdG5hbWUsXHJcbiAgICAgICAgICAgIHBvcnQ6IHRhcmdldC5wb3J0IHx8IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgcGF0aDogYCR7dGFyZ2V0LnBhdGhuYW1lfSR7dGFyZ2V0LnNlYXJjaH1gLFxyXG4gICAgICAgICAgICBtZXRob2Q6ICdHRVQnLFxyXG4gICAgICAgICAgICBoZWFkZXJzOiB7XHJcbiAgICAgICAgICAgICAgICAnVXNlci1BZ2VudCc6ICdmaWdtYS1pbXBvcnRlci1jb2Nvcy8xLjAnLFxyXG4gICAgICAgICAgICAgICAgQWNjZXB0OiAnYXBwbGljYXRpb24vanNvbiwgaW1hZ2UvKiwgKi8qJyxcclxuICAgICAgICAgICAgICAgIC4uLm9wdGlvbnMuaGVhZGVycyxcclxuICAgICAgICAgICAgfSxcclxuICAgICAgICB9LCAocmVzcG9uc2UpID0+IHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdHVzID0gcmVzcG9uc2Uuc3RhdHVzQ29kZSA/PyAwO1xyXG4gICAgICAgICAgICBjb25zdCBjb250ZW50TGVuZ3RoID0gcmVzcG9uc2UuaGVhZGVyc1snY29udGVudC1sZW5ndGgnXTtcclxuICAgICAgICAgICAgY29uc3QgcGFyc2VkTGVuZ3RoID0gdHlwZW9mIGNvbnRlbnRMZW5ndGggPT09ICdzdHJpbmcnICYmIC9eXFxkKyQvLnRlc3QoY29udGVudExlbmd0aClcclxuICAgICAgICAgICAgICAgID8gTnVtYmVyKGNvbnRlbnRMZW5ndGgpIDogTmFOO1xyXG4gICAgICAgICAgICB0b3RhbEJ5dGVzID0gTnVtYmVyLmlzU2FmZUludGVnZXIocGFyc2VkTGVuZ3RoKSAmJiBwYXJzZWRMZW5ndGggPj0gMCA/IHBhcnNlZExlbmd0aCA6IG51bGw7XHJcbiAgICAgICAgICAgIGxhc3REYXRhQXQgPSBEYXRlLm5vdygpO1xyXG4gICAgICAgICAgICB0cmFjZS5ldmVudCgn5pS25Yiw5ZON5bqU5aS0Jywge1xyXG4gICAgICAgICAgICAgICAgc3RhdHVzLFxyXG4gICAgICAgICAgICAgICAgcmV0cnlBZnRlcjogcmVzcG9uc2UuaGVhZGVyc1sncmV0cnktYWZ0ZXInXSxcclxuICAgICAgICAgICAgICAgIGNvbnRlbnRUeXBlOiByZXNwb25zZS5oZWFkZXJzWydjb250ZW50LXR5cGUnXSxcclxuICAgICAgICAgICAgICAgIGNvbnRlbnRFbmNvZGluZzogcmVzcG9uc2UuaGVhZGVyc1snY29udGVudC1lbmNvZGluZyddLFxyXG4gICAgICAgICAgICAgICAgdG90YWxCeXRlcyxcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICAgIHJlc3BvbnNlLm9uKCdhYm9ydGVkJywgKCkgPT4ge1xyXG4gICAgICAgICAgICAgICAgc3RvcFByb2dyZXNzKCk7XHJcbiAgICAgICAgICAgICAgICB0cmFjZS5ldmVudCgn5ZON5bqU5Lit5patJywgdHJhbnNmZXJTdGF0cygpKTtcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICAgIHJlc3BvbnNlLm9uKCdjbG9zZScsICgpID0+IHtcclxuICAgICAgICAgICAgICAgIHN0b3BQcm9ncmVzcygpO1xyXG4gICAgICAgICAgICAgICAgaWYgKCFyZXNwb25zZS5jb21wbGV0ZSkgdHJhY2UuZXZlbnQoJ+WTjeW6lOaPkOWJjeWFs+mXrScsIHRyYW5zZmVyU3RhdHMoKSk7XHJcbiAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICBjb25zdCBsb2NhdGlvbiA9IHJlc3BvbnNlLmhlYWRlcnMubG9jYXRpb247XHJcbiAgICAgICAgICAgIGlmIChzdGF0dXMgPj0gMzAwICYmIHN0YXR1cyA8IDQwMCAmJiBsb2NhdGlvbikge1xyXG4gICAgICAgICAgICAgICAgcmVzcG9uc2UucmVzdW1lKCk7XHJcbiAgICAgICAgICAgICAgICBpZiAocmVkaXJlY3RzID49IDUpIHtcclxuICAgICAgICAgICAgICAgICAgICB0cmFjZS5ldmVudCgn5aSx6LSl77ya6YeN5a6a5ZCR5qyh5pWw6L+H5aSaJyk7XHJcbiAgICAgICAgICAgICAgICAgICAgcmVqZWN0KG5ldyBFcnJvcign5LiL6L296YeN5a6a5ZCR5qyh5pWw6L+H5aSa44CCJykpO1xyXG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIHRyYWNlLmRvbmUoeyBzdGF0dXMsIHJlZGlyZWN0ZWQ6IHRydWUgfSk7XHJcbiAgICAgICAgICAgICAgICByZXNvbHZlKHJlcXVlc3RPbmNlKG5ldyBVUkwobG9jYXRpb24sIHRhcmdldCkudG9TdHJpbmcoKSwgb3B0aW9ucywgcmVkaXJlY3RzICsgMSkpO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGNodW5rczogQnVmZmVyW10gPSBbXTtcclxuICAgICAgICAgICAgLy8gSGVhcnRiZWF0cyBhbHNvIHJlcG9ydCBhIHN0YWxsZWQgYm9keSB3aXRoIG5vIGRhdGEgZXZlbnRzLiBUaGV5XHJcbiAgICAgICAgICAgIC8vIG5ldmVyIGFib3J0L3JldHJ5IHJlcXVlc3RzIGFuZCBhcmUgcmVtb3ZlZCBvbiBldmVyeSBjbG9zZSBwYXRoLlxyXG4gICAgICAgICAgICBwcm9ncmVzc1RpbWVyID0gc2V0SW50ZXJ2YWwoKCkgPT4gdHJhY2UuZXZlbnQoJ+aOpeaUtui/m+W6picsIHRyYW5zZmVyU3RhdHMoKSksIDVfMDAwKTtcclxuICAgICAgICAgICAgcHJvZ3Jlc3NUaW1lci51bnJlZigpO1xyXG4gICAgICAgICAgICByZXNwb25zZS5vbignZGF0YScsIChjaHVuazogQnVmZmVyKSA9PiB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBmaXJzdENodW5rID0gbGVuZ3RoID09PSAwO1xyXG4gICAgICAgICAgICAgICAgbGVuZ3RoICs9IGNodW5rLmxlbmd0aDtcclxuICAgICAgICAgICAgICAgIGxhc3REYXRhQXQgPSBEYXRlLm5vdygpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGZpcnN0Q2h1bmspIHRyYWNlLmV2ZW50KCfmlLbliLDpppbmrrXlhoXlrrknLCB0cmFuc2ZlclN0YXRzKCkpO1xyXG4gICAgICAgICAgICAgICAgaWYgKHRvdGFsQnl0ZXMgIT09IG51bGwgJiYgbGVuZ3RoID49IHRvdGFsQnl0ZXMpIHtcclxuICAgICAgICAgICAgICAgICAgICB0cmFjZS5ldmVudCgn5bey5pS25Yiw5aOw5piO5aSn5bCP77yM562J5b6F5ZON5bqU57uT5p2fJywgdHJhbnNmZXJTdGF0cygpKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChsZW5ndGggPiBNQVhfUkVTUE9OU0VfQllURVMpIHtcclxuICAgICAgICAgICAgICAgICAgICByZXEuZGVzdHJveShuZXcgRXJyb3IoJ+WTjeW6lOi2hei/hyAyMDAgTUIg5a6J5YWo5LiK6ZmQ44CCJykpO1xyXG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGNodW5rcy5wdXNoKGNodW5rKTtcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICAgIHJlc3BvbnNlLm9uKCdlbmQnLCAoKSA9PiB7XHJcbiAgICAgICAgICAgICAgICBzdG9wUHJvZ3Jlc3MoKTtcclxuICAgICAgICAgICAgICAgIHRyYWNlLmRvbmUoeyBzdGF0dXMsIGJ5dGVzOiBsZW5ndGgsIC4uLnRyYW5zZmVyU3RhdHMoKSB9KTtcclxuICAgICAgICAgICAgICAgIHJlc29sdmUoe1xyXG4gICAgICAgICAgICAgICAgICAgIHN0YXR1cyxcclxuICAgICAgICAgICAgICAgICAgICBoZWFkZXJzOiByZXNwb25zZS5oZWFkZXJzLFxyXG4gICAgICAgICAgICAgICAgICAgIGJvZHk6IEJ1ZmZlci5jb25jYXQoY2h1bmtzKSxcclxuICAgICAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9KTtcclxuXHJcbiAgICAgICAgY29uc3QgYWJvcnQgPSAoKSA9PiByZXEuZGVzdHJveShuZXcgQ2FuY2VsbGVkRXJyb3IoKSk7XHJcbiAgICAgICAgb3B0aW9ucy5zaWduYWw/LmFkZEV2ZW50TGlzdGVuZXIoJ2Fib3J0JywgYWJvcnQsIHsgb25jZTogdHJ1ZSB9KTtcclxuICAgICAgICByZXEuc2V0VGltZW91dChvcHRpb25zLnRpbWVvdXRNcyA/PyAzMF8wMDAsICgpID0+IHtcclxuICAgICAgICAgICAgdHJhY2UuZXZlbnQoJ+i/nuaOpeaXoOaVsOaNrui2heaXticsIHRyYW5zZmVyU3RhdHMoKSk7XHJcbiAgICAgICAgICAgIHJlcS5kZXN0cm95KG5ldyBFcnJvcign6K+35rGC6LaF5pe244CCJykpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIHJlcS5vbignZXJyb3InLCAoZXJyb3IpID0+IHtcclxuICAgICAgICAgICAgc3RvcFByb2dyZXNzKCk7XHJcbiAgICAgICAgICAgIHRyYWNlLmV2ZW50KCfor7fmsYLplJnor6/ml7bmjqXmlLbnirbmgIEnLCB0cmFuc2ZlclN0YXRzKCkpO1xyXG4gICAgICAgICAgICB0cmFjZS5mYWlsKGVycm9yKTtcclxuICAgICAgICAgICAgb3B0aW9ucy5zaWduYWw/LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ2Fib3J0JywgYWJvcnQpO1xyXG4gICAgICAgICAgICByZWplY3QoZXJyb3IpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIHJlcS5vbignY2xvc2UnLCAoKSA9PiB7XHJcbiAgICAgICAgICAgIHN0b3BQcm9ncmVzcygpO1xyXG4gICAgICAgICAgICBvcHRpb25zLnNpZ25hbD8ucmVtb3ZlRXZlbnRMaXN0ZW5lcignYWJvcnQnLCBhYm9ydCk7XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgcmVxLmVuZCgpO1xyXG4gICAgfSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVycm9yTWVzc2FnZShib2R5OiBCdWZmZXIsIHN0YXR1czogbnVtYmVyKTogc3RyaW5nIHtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgdmFsdWUgPSBKU09OLnBhcnNlKGJvZHkudG9TdHJpbmcoJ3V0ZjgnKSkgYXMgeyBlcnI/OiBzdHJpbmc7IG1lc3NhZ2U/OiBzdHJpbmc7IHN0YXR1cz86IG51bWJlciB9O1xyXG4gICAgICAgIHJldHVybiB2YWx1ZS5lcnIgfHwgdmFsdWUubWVzc2FnZSB8fCBgRmlnbWEgQVBJIOivt+axguWksei0pSAoJHt2YWx1ZS5zdGF0dXMgPz8gc3RhdHVzfSlgO1xyXG4gICAgfSBjYXRjaCB7XHJcbiAgICAgICAgcmV0dXJuIGBGaWdtYSBBUEkg6K+35rGC5aSx6LSlICgke3N0YXR1c30pYDtcclxuICAgIH1cclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcmVxdWVzdFdpdGhSZXRyeSh1cmw6IHN0cmluZywgb3B0aW9uczogUmVxdWVzdE9wdGlvbnMgPSB7fSk6IFByb21pc2U8UmF3UmVzcG9uc2U+IHtcclxuICAgIGNvbnN0IHJldHJpZXMgPSBvcHRpb25zLnJldHJpZXMgPz8gMztcclxuICAgIGxldCBhdHRlbXB0ID0gMDtcclxuICAgIGNvbnN0IHRyYWNlID0gZGlhZ25vc3RpY1N0YXJ0KG9wdGlvbnMuZGlhZ25vc3RpY0xhYmVsID8/ICdGaWdtYSDor7fmsYInLCB7IG1heEF0dGVtcHRzOiByZXRyaWVzICsgMSB9KTtcclxuICAgIHdoaWxlICh0cnVlKSB7XHJcbiAgICAgICAgaWYgKG9wdGlvbnMuc2lnbmFsPy5hYm9ydGVkKSB7XHJcbiAgICAgICAgICAgIHRyYWNlLmZhaWwobmV3IENhbmNlbGxlZEVycm9yKCkpO1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgQ2FuY2VsbGVkRXJyb3IoKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgdHJhY2UuZXZlbnQoJ+WwneivlScsIHsgYXR0ZW1wdDogYXR0ZW1wdCArIDEgfSk7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlc3BvbnNlID0gYXdhaXQgcmVxdWVzdE9uY2UodXJsLCBvcHRpb25zKTtcclxuICAgICAgICAgICAgaWYgKHJlc3BvbnNlLnN0YXR1cyA+PSAyMDAgJiYgcmVzcG9uc2Uuc3RhdHVzIDwgMzAwKSB7XHJcbiAgICAgICAgICAgICAgICB0cmFjZS5kb25lKHsgc3RhdHVzOiByZXNwb25zZS5zdGF0dXMsIGJ5dGVzOiByZXNwb25zZS5ib2R5Lmxlbmd0aCB9KTtcclxuICAgICAgICAgICAgICAgIHJldHVybiByZXNwb25zZTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCByZXRyeWFibGUgPSByZXNwb25zZS5zdGF0dXMgPT09IDQyOSB8fCByZXNwb25zZS5zdGF0dXMgPj0gNTAwO1xyXG4gICAgICAgICAgICBpZiAoIXJldHJ5YWJsZSB8fCBhdHRlbXB0ID49IHJldHJpZXMpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihlcnJvck1lc3NhZ2UocmVzcG9uc2UuYm9keSwgcmVzcG9uc2Uuc3RhdHVzKSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgcmV0cnlBZnRlciA9IE51bWJlcihyZXNwb25zZS5oZWFkZXJzWydyZXRyeS1hZnRlciddKTtcclxuICAgICAgICAgICAgY29uc3QgZGVsYXkgPSBOdW1iZXIuaXNGaW5pdGUocmV0cnlBZnRlcikgJiYgcmV0cnlBZnRlciA+IDBcclxuICAgICAgICAgICAgICAgID8gTWF0aC5taW4ocmV0cnlBZnRlciAqIDEwMDAsIDE1XzAwMClcclxuICAgICAgICAgICAgICAgIDogTWF0aC5taW4oNzUwICogKDIgKiogYXR0ZW1wdCksIDhfMDAwKTtcclxuICAgICAgICAgICAgdHJhY2UuZXZlbnQoJ+etieW+hemHjeivlScsIHsgc3RhdHVzOiByZXNwb25zZS5zdGF0dXMsIG5leHRBdHRlbXB0OiBhdHRlbXB0ICsgMiwgZGVsYXlNczogZGVsYXkgfSk7XHJcbiAgICAgICAgICAgIGF3YWl0IG5ldyBQcm9taXNlPHZvaWQ+KChyZXNvbHZlLCByZWplY3QpID0+IHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHRpbWVyID0gc2V0VGltZW91dChyZXNvbHZlLCBkZWxheSk7XHJcbiAgICAgICAgICAgICAgICBvcHRpb25zLnNpZ25hbD8uYWRkRXZlbnRMaXN0ZW5lcignYWJvcnQnLCAoKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgY2xlYXJUaW1lb3V0KHRpbWVyKTtcclxuICAgICAgICAgICAgICAgICAgICByZWplY3QobmV3IENhbmNlbGxlZEVycm9yKCkpO1xyXG4gICAgICAgICAgICAgICAgfSwgeyBvbmNlOiB0cnVlIH0pO1xyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICAgICAgYXR0ZW1wdCArPSAxO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHRyYWNlLmV2ZW50KCflsJ3or5XlpLHotKUnLCB7IGF0dGVtcHQ6IGF0dGVtcHQgKyAxIH0pO1xyXG4gICAgICAgICAgICBpZiAoZXJyb3IgaW5zdGFuY2VvZiBDYW5jZWxsZWRFcnJvciB8fCBvcHRpb25zLnNpZ25hbD8uYWJvcnRlZCkge1xyXG4gICAgICAgICAgICAgICAgdHJhY2UuZmFpbChlcnJvcik7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgQ2FuY2VsbGVkRXJyb3IoKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoYXR0ZW1wdCA+PSByZXRyaWVzKSB7XHJcbiAgICAgICAgICAgICAgICB0cmFjZS5mYWlsKGVycm9yKTtcclxuICAgICAgICAgICAgICAgIHRocm93IGVycm9yO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHRyYWNlLmV2ZW50KCfnrYnlvoXph43or5UnLCB7IG5leHRBdHRlbXB0OiBhdHRlbXB0ICsgMiwgZGVsYXlNczogTWF0aC5taW4oNzUwICogKDIgKiogYXR0ZW1wdCksIDhfMDAwKSB9KTtcclxuICAgICAgICAgICAgYXdhaXQgbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHNldFRpbWVvdXQocmVzb2x2ZSwgTWF0aC5taW4oNzUwICogKDIgKiogYXR0ZW1wdCksIDhfMDAwKSkpO1xyXG4gICAgICAgICAgICBhdHRlbXB0ICs9IDE7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59XHJcblxyXG5leHBvcnQgY2xhc3MgRmlnbWFDbGllbnQge1xyXG4gICAgY29uc3RydWN0b3IoXHJcbiAgICAgICAgcHJpdmF0ZSByZWFkb25seSB0b2tlbjogc3RyaW5nLFxyXG4gICAgICAgIHByaXZhdGUgcmVhZG9ubHkgc2lnbmFsPzogQWJvcnRTaWduYWwsXHJcbiAgICApIHt9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBqc29uPFQ+KHBhdGg6IHN0cmluZyk6IFByb21pc2U8VD4ge1xyXG4gICAgICAgIGNvbnN0IHJlc3BvbnNlID0gYXdhaXQgcmVxdWVzdFdpdGhSZXRyeShgJHtBUElfQkFTRX0ke3BhdGh9YCwge1xyXG4gICAgICAgICAgICBzaWduYWw6IHRoaXMuc2lnbmFsLFxyXG4gICAgICAgICAgICBoZWFkZXJzOiB7ICdYLUZpZ21hLVRva2VuJzogdGhpcy50b2tlbiB9LFxyXG4gICAgICAgICAgICBkaWFnbm9zdGljTGFiZWw6IGBGaWdtYSBBUEkgJHtwYXRoLnNwbGl0KCc/JylbMF19YCxcclxuICAgICAgICB9KTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICByZXR1cm4gSlNPTi5wYXJzZShyZXNwb25zZS5ib2R5LnRvU3RyaW5nKCd1dGY4JykpIGFzIFQ7XHJcbiAgICAgICAgfSBjYXRjaCB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignRmlnbWEgQVBJIOi/lOWbnuS6huaXoOaViCBKU09O44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG5cclxuICAgIGFzeW5jIHZlcmlmeSgpOiBQcm9taXNlPHsgaWQ6IHN0cmluZzsgZW1haWw/OiBzdHJpbmc7IGhhbmRsZT86IHN0cmluZyB9PiB7XHJcbiAgICAgICAgcmV0dXJuIHRoaXMuanNvbignL3YxL21lJyk7XHJcbiAgICB9XHJcblxyXG4gICAgYXN5bmMgZ2V0RmlsZShmaWxlS2V5OiBzdHJpbmcpOiBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHVua25vd24+PiB7XHJcbiAgICAgICAgcmV0dXJuIHRoaXMuanNvbihgL3YxL2ZpbGVzLyR7ZW5jb2RlVVJJQ29tcG9uZW50KGZpbGVLZXkpfT9nZW9tZXRyeT1wYXRocyZwbHVnaW5fZGF0YT1zaGFyZWRgKTtcclxuICAgIH1cclxuXHJcbiAgICAvKiogUm91bmQtdHJpcCBhbHdheXMgcmVhZHMgdGhlIGNvbXBsZXRlIGN1cnJlbnQgZmlsZSBhbmQgZXhwbGljaXRseSByZXF1ZXN0cyBzaGFyZWQgcGx1Z2luIGRhdGEuICovXHJcbiAgICBhc3luYyBnZXRSb3VuZHRyaXBGaWxlKGZpbGVLZXk6IHN0cmluZyk6IFByb21pc2U8UmVjb3JkPHN0cmluZywgdW5rbm93bj4+IHtcclxuICAgICAgICByZXR1cm4gdGhpcy5qc29uKHJvdW5kdHJpcEZpbGVQYXRoKGZpbGVLZXkpKTtcclxuICAgIH1cclxuXHJcbiAgICBhc3luYyBnZXROb2RlKGZpbGVLZXk6IHN0cmluZywgbm9kZUlkOiBzdHJpbmcpOiBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHVua25vd24+PiB7XHJcbiAgICAgICAgY29uc3QgaWRzID0gZW5jb2RlVVJJQ29tcG9uZW50KG5vZGVJZCk7XHJcbiAgICAgICAgcmV0dXJuIHRoaXMuanNvbihgL3YxL2ZpbGVzLyR7ZW5jb2RlVVJJQ29tcG9uZW50KGZpbGVLZXkpfS9ub2Rlcz9pZHM9JHtpZHN9Jmdlb21ldHJ5PXBhdGhzJnBsdWdpbl9kYXRhPXNoYXJlZGApO1xyXG4gICAgfVxyXG5cclxuICAgIC8qKiBSZWFkIG9ubHkgdGhlIHNlbGVjdGVkIGNvcHkgYW5kIGFsbCBvZiBpdHMgZGVzY2VuZGFudHMsIGluY2x1ZGluZyBjcm9zcy1wbHVnaW4gbWV0YWRhdGEuICovXHJcbiAgICBhc3luYyBvcHRpbWl6YXRpb25GcmFtZShmaWxlS2V5OiBzdHJpbmcsIG5vZGVJZDogc3RyaW5nKTogUHJvbWlzZTxSZWNvcmQ8c3RyaW5nLCB1bmtub3duPj4ge1xyXG4gICAgICAgIGNvbnN0IHF1ZXJ5ID0gbmV3IFVSTFNlYXJjaFBhcmFtcyh7IGlkczogbm9kZUlkLCBnZW9tZXRyeTogJ3BhdGhzJywgcGx1Z2luX2RhdGE6ICdzaGFyZWQnIH0pO1xyXG4gICAgICAgIGNvbnN0IHBheWxvYWQgPSBhd2FpdCB0aGlzLmpzb248eyBub2Rlcz86IFJlY29yZDxzdHJpbmcsIHsgZG9jdW1lbnQ/OiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiB9IHwgbnVsbD4gfT4oXHJcbiAgICAgICAgICAgIGAvdjEvZmlsZXMvJHtlbmNvZGVVUklDb21wb25lbnQoZmlsZUtleSl9L25vZGVzPyR7cXVlcnl9YCxcclxuICAgICAgICApO1xyXG4gICAgICAgIGNvbnN0IGZyYW1lID0gcGF5bG9hZC5ub2Rlcz8uW25vZGVJZF0/LmRvY3VtZW50O1xyXG4gICAgICAgIGlmICghZnJhbWUgfHwgZnJhbWUuaWQgIT09IG5vZGVJZCB8fCBmcmFtZS50eXBlICE9PSAnRlJBTUUnKSB0aHJvdyBuZXcgRXJyb3IoJ+ivt+WkjeWItuW5tueymOi0tOWNleS4queVjOmdouaguSBGcmFtZSDnmoTpk77mjqXjgIInKTtcclxuICAgICAgICByZXR1cm4gZnJhbWU7XHJcbiAgICB9XHJcblxyXG4gICAgLyoqIFB1Ymxpc2hlZCBjb21wb25lbnQgbWV0YWRhdGEgaWRlbnRpZmllcyBpdHMgYWN0dWFsIHNvdXJjZSBmaWxlIGFuZCBub2RlLiAqL1xyXG4gICAgYXN5bmMgZ2V0Q29tcG9uZW50KGtleTogc3RyaW5nKTogUHJvbWlzZTxSZWNvcmQ8c3RyaW5nLCB1bmtub3duPj4ge1xyXG4gICAgICAgIHJldHVybiB0aGlzLmpzb24oYC92MS9jb21wb25lbnRzLyR7ZW5jb2RlVVJJQ29tcG9uZW50KGtleSl9YCk7XHJcbiAgICB9XHJcblxyXG4gICAgYXN5bmMgZ2V0SW1hZ2VVcmxzKFxyXG4gICAgICAgIGZpbGVLZXk6IHN0cmluZyxcclxuICAgICAgICBub2RlSWRzOiBzdHJpbmdbXSxcclxuICAgICAgICBmb3JtYXQ6ICdwbmcnIHwgJ3N2ZycsXHJcbiAgICAgICAgc2NhbGU6IG51bWJlcixcclxuICAgICAgICB1c2VBYnNvbHV0ZUJvdW5kcyA9IHRydWUsXHJcbiAgICAgICAgbm9kZU5hbWVzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge30sXHJcbiAgICApOiBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IG51bGw+PiB7XHJcbiAgICAgICAgY29uc3QgcmVzdWx0OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBudWxsPiA9IHt9O1xyXG4gICAgICAgIGZvciAobGV0IGluZGV4ID0gMDsgaW5kZXggPCBub2RlSWRzLmxlbmd0aDsgaW5kZXggKz0gMTAwKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGJhdGNoID0gbm9kZUlkcy5zbGljZShpbmRleCwgaW5kZXggKyAxMDApO1xyXG4gICAgICAgICAgICBjb25zdCBwYXlsb2FkID0gYXdhaXQgZGlhZ25vc3RpY1Rhc2soJ0ZpZ21hIOWbvueJh+WvvOWHuuaJueasoScsIHtcclxuICAgICAgICAgICAgICAgIGJhdGNoOiBpbmRleCAvIDEwMCArIDEsXHJcbiAgICAgICAgICAgICAgICBiYXRjaGVzOiBNYXRoLmNlaWwobm9kZUlkcy5sZW5ndGggLyAxMDApLFxyXG4gICAgICAgICAgICAgICAgY291bnQ6IGJhdGNoLmxlbmd0aCxcclxuICAgICAgICAgICAgICAgIHNjYWxlLCB1c2VBYnNvbHV0ZUJvdW5kcyxcclxuICAgICAgICAgICAgICAgIG5vZGVzOiBiYXRjaC5tYXAoKGlkKSA9PiAoeyBpZCwgbmFtZTogbm9kZU5hbWVzW2lkXSB9KSksXHJcbiAgICAgICAgICAgIH0sICgpID0+IHRoaXMuanNvbjx7IGltYWdlcz86IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IG51bGw+OyBlcnI/OiBzdHJpbmcgfT4oXHJcbiAgICAgICAgICAgICAgICByZW5kZXJlZEltYWdlUGF0aChmaWxlS2V5LCBiYXRjaCwgZm9ybWF0LCBzY2FsZSwgdXNlQWJzb2x1dGVCb3VuZHMpLFxyXG4gICAgICAgICAgICApKTtcclxuICAgICAgICAgICAgT2JqZWN0LmFzc2lnbihyZXN1bHQsIHBheWxvYWQuaW1hZ2VzID8/IHt9KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHJlc3VsdDtcclxuICAgIH1cclxuXHJcbiAgICAvKiogUmVzb2x2ZSBJTUFHRSBwYWludCBpbWFnZVJlZiB2YWx1ZXMgdG8gdGhlaXIgb3JpZ2luYWwgdGVtcG9yYXJ5IGRvd25sb2FkIFVSTHMuICovXHJcbiAgICBhc3luYyBnZXRJbWFnZUZpbGxVcmxzKGZpbGVLZXk6IHN0cmluZyk6IFByb21pc2U8UmVjb3JkPHN0cmluZywgc3RyaW5nIHwgbnVsbD4+IHtcclxuICAgICAgICBjb25zdCBwYXlsb2FkID0gYXdhaXQgdGhpcy5qc29uPEltYWdlRmlsbFJlc3BvbnNlPihcclxuICAgICAgICAgICAgaW1hZ2VGaWxsUGF0aChmaWxlS2V5KSxcclxuICAgICAgICApO1xyXG4gICAgICAgIHJldHVybiBpbWFnZUZpbGxVcmxzRnJvbVJlc3BvbnNlKHBheWxvYWQpO1xyXG4gICAgfVxyXG5cclxuICAgIGFzeW5jIGRvd25sb2FkKHVybDogc3RyaW5nLCBub2RlTGFiZWwgPSAn5pyq5oyH5a6a6IqC54K5Jyk6IFByb21pc2U8QnVmZmVyPiB7XHJcbiAgICAgICAgY29uc3QgcmVzcG9uc2UgPSBhd2FpdCByZXF1ZXN0V2l0aFJldHJ5KHVybCwge1xyXG4gICAgICAgICAgICBzaWduYWw6IHRoaXMuc2lnbmFsLFxyXG4gICAgICAgICAgICBoZWFkZXJzOiB7IEFjY2VwdDogJ2ltYWdlLyosKi8qJyB9LFxyXG4gICAgICAgICAgICByZXRyaWVzOiAyLFxyXG4gICAgICAgICAgICB0aW1lb3V0TXM6IDQ1XzAwMCxcclxuICAgICAgICAgICAgZGlhZ25vc3RpY0xhYmVsOiBg5Zu+54mH5LiL6L29ICR7bm9kZUxhYmVsfWAsXHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgcmV0dXJuIHJlc3BvbnNlLmJvZHk7XHJcbiAgICB9XHJcbn1cclxuIl19