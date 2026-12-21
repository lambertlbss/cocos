"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.shouldGenerateMask = shouldGenerateMask;
exports.setMaskShapeSafely = setMaskShapeSafely;
/** Only the helper for an elliptical TILED image needs a runtime mask. */
function shouldGenerateMask(spec, target = 'node') {
    var _a;
    const skip = (reason) => ({ shouldMask: false, reason, maskType: null });
    if (target === 'tiled-helper') {
        return (spec.action === 'generate' || spec.action === 'render')
            && Boolean((_a = spec.sprite) === null || _a === void 0 ? void 0 : _a.tiled) && spec.figmaType === 'ELLIPSE'
            ? { shouldMask: true, reason: 'tiled-ellipse-shape', maskType: 'ellipse' }
            : skip('no-tiled-ellipse');
    }
    if (spec.isRoot)
        return skip('import-root');
    if (spec.action !== 'generate')
        return skip('not-generated-container');
    if (spec.sprite)
        return skip('rasterized-node');
    if (spec.kind === 'label' || spec.kind === 'richText'
        || ['TEXT', 'VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'LINE', 'REGULAR_POLYGON'].includes(spec.figmaType)) {
        return skip('not-container');
    }
    if (!spec.clipsContent)
        return skip('clip-content-disabled');
    if (!spec.children.length)
        return skip('no-children');
    // Figma clip content never creates a runtime mask on the imported container.
    return skip('container-clipping-disabled');
}
/** Cocos 3.8.x invokes Mask.onLoad only after activation in the scene hierarchy. */
function setMaskShapeSafely(mask, type) {
    if (mask.type === type && mask.inverted === false)
        return;
    if (mask.subComp === null) {
        // 3.8.7 serialized fields: public setters can dereference a null subComp.
        // Store configuration for the normal onLoad; never activate hidden nodes
        // or manually invoke lifecycle methods just to initialize a renderer.
        if (!Object.prototype.hasOwnProperty.call(mask, '_type')
            || !Object.prototype.hasOwnProperty.call(mask, '_inverted')) {
            throw new Error('Mask 尚未初始化且引擎字段不兼容，已停止配置；请检查 Cocos Creator 版本。');
        }
        mask._type = type;
        mask._inverted = false;
        return;
    }
    if (mask.type !== type)
        mask.type = type;
    if (mask.inverted !== false)
        mask.inverted = false;
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibWFzay1wb2xpY3kuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi9zb3VyY2UvbWFzay1wb2xpY3kudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFVQSxnREFtQkM7QUFHRCxnREFnQkM7QUF2Q0QsMEVBQTBFO0FBQzFFLFNBQWdCLGtCQUFrQixDQUFDLElBQW1CLEVBQUUsU0FBcUIsTUFBTTs7SUFDL0UsTUFBTSxJQUFJLEdBQUcsQ0FBQyxNQUFjLEVBQWdCLEVBQUUsQ0FBQyxDQUFDLEVBQUUsVUFBVSxFQUFFLEtBQUssRUFBRSxNQUFNLEVBQUUsUUFBUSxFQUFFLElBQUksRUFBRSxDQUFDLENBQUM7SUFDL0YsSUFBSSxNQUFNLEtBQUssY0FBYyxFQUFFLENBQUM7UUFDNUIsT0FBTyxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssVUFBVSxJQUFJLElBQUksQ0FBQyxNQUFNLEtBQUssUUFBUSxDQUFDO2VBQ3hELE9BQU8sQ0FBQyxNQUFBLElBQUksQ0FBQyxNQUFNLDBDQUFFLEtBQUssQ0FBQyxJQUFJLElBQUksQ0FBQyxTQUFTLEtBQUssU0FBUztZQUM5RCxDQUFDLENBQUMsRUFBRSxVQUFVLEVBQUUsSUFBSSxFQUFFLE1BQU0sRUFBRSxxQkFBcUIsRUFBRSxRQUFRLEVBQUUsU0FBUyxFQUFFO1lBQzFFLENBQUMsQ0FBQyxJQUFJLENBQUMsa0JBQWtCLENBQUMsQ0FBQztJQUNuQyxDQUFDO0lBQ0QsSUFBSSxJQUFJLENBQUMsTUFBTTtRQUFFLE9BQU8sSUFBSSxDQUFDLGFBQWEsQ0FBQyxDQUFDO0lBQzVDLElBQUksSUFBSSxDQUFDLE1BQU0sS0FBSyxVQUFVO1FBQUUsT0FBTyxJQUFJLENBQUMseUJBQXlCLENBQUMsQ0FBQztJQUN2RSxJQUFJLElBQUksQ0FBQyxNQUFNO1FBQUUsT0FBTyxJQUFJLENBQUMsaUJBQWlCLENBQUMsQ0FBQztJQUNoRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssT0FBTyxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssVUFBVTtXQUM5QyxDQUFDLE1BQU0sRUFBRSxRQUFRLEVBQUUsbUJBQW1CLEVBQUUsTUFBTSxFQUFFLE1BQU0sRUFBRSxpQkFBaUIsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLEVBQUUsQ0FBQztRQUN6RyxPQUFPLElBQUksQ0FBQyxlQUFlLENBQUMsQ0FBQztJQUNqQyxDQUFDO0lBQ0QsSUFBSSxDQUFDLElBQUksQ0FBQyxZQUFZO1FBQUUsT0FBTyxJQUFJLENBQUMsdUJBQXVCLENBQUMsQ0FBQztJQUM3RCxJQUFJLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxNQUFNO1FBQUUsT0FBTyxJQUFJLENBQUMsYUFBYSxDQUFDLENBQUM7SUFDdEQsNkVBQTZFO0lBQzdFLE9BQU8sSUFBSSxDQUFDLDZCQUE2QixDQUFDLENBQUM7QUFDL0MsQ0FBQztBQUVELG9GQUFvRjtBQUNwRixTQUFnQixrQkFBa0IsQ0FBQyxJQUFTLEVBQUUsSUFBWTtJQUN0RCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssSUFBSSxJQUFJLElBQUksQ0FBQyxRQUFRLEtBQUssS0FBSztRQUFFLE9BQU87SUFDMUQsSUFBSSxJQUFJLENBQUMsT0FBTyxLQUFLLElBQUksRUFBRSxDQUFDO1FBQ3hCLDBFQUEwRTtRQUMxRSx5RUFBeUU7UUFDekUsc0VBQXNFO1FBQ3RFLElBQUksQ0FBQyxNQUFNLENBQUMsU0FBUyxDQUFDLGNBQWMsQ0FBQyxJQUFJLENBQUMsSUFBSSxFQUFFLE9BQU8sQ0FBQztlQUNqRCxDQUFDLE1BQU0sQ0FBQyxTQUFTLENBQUMsY0FBYyxDQUFDLElBQUksQ0FBQyxJQUFJLEVBQUUsV0FBVyxDQUFDLEVBQUUsQ0FBQztZQUM5RCxNQUFNLElBQUksS0FBSyxDQUFDLGdEQUFnRCxDQUFDLENBQUM7UUFDdEUsQ0FBQztRQUNELElBQUksQ0FBQyxLQUFLLEdBQUcsSUFBSSxDQUFDO1FBQ2xCLElBQUksQ0FBQyxTQUFTLEdBQUcsS0FBSyxDQUFDO1FBQ3ZCLE9BQU87SUFDWCxDQUFDO0lBQ0QsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLElBQUk7UUFBRSxJQUFJLENBQUMsSUFBSSxHQUFHLElBQUksQ0FBQztJQUN6QyxJQUFJLElBQUksQ0FBQyxRQUFRLEtBQUssS0FBSztRQUFFLElBQUksQ0FBQyxRQUFRLEdBQUcsS0FBSyxDQUFDO0FBQ3ZELENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgdHlwZSB7IFNjZW5lTm9kZVNwZWMgfSBmcm9tICcuL3R5cGVzJztcclxuXHJcbmV4cG9ydCB0eXBlIE1hc2tUYXJnZXQgPSAnbm9kZScgfCAndGlsZWQtaGVscGVyJztcclxuZXhwb3J0IGludGVyZmFjZSBNYXNrRGVjaXNpb24ge1xyXG4gICAgc2hvdWxkTWFzazogYm9vbGVhbjtcclxuICAgIHJlYXNvbjogc3RyaW5nO1xyXG4gICAgbWFza1R5cGU6ICdlbGxpcHNlJyB8IG51bGw7XHJcbn1cclxuXHJcbi8qKiBPbmx5IHRoZSBoZWxwZXIgZm9yIGFuIGVsbGlwdGljYWwgVElMRUQgaW1hZ2UgbmVlZHMgYSBydW50aW1lIG1hc2suICovXHJcbmV4cG9ydCBmdW5jdGlvbiBzaG91bGRHZW5lcmF0ZU1hc2soc3BlYzogU2NlbmVOb2RlU3BlYywgdGFyZ2V0OiBNYXNrVGFyZ2V0ID0gJ25vZGUnKTogTWFza0RlY2lzaW9uIHtcclxuICAgIGNvbnN0IHNraXAgPSAocmVhc29uOiBzdHJpbmcpOiBNYXNrRGVjaXNpb24gPT4gKHsgc2hvdWxkTWFzazogZmFsc2UsIHJlYXNvbiwgbWFza1R5cGU6IG51bGwgfSk7XHJcbiAgICBpZiAodGFyZ2V0ID09PSAndGlsZWQtaGVscGVyJykge1xyXG4gICAgICAgIHJldHVybiAoc3BlYy5hY3Rpb24gPT09ICdnZW5lcmF0ZScgfHwgc3BlYy5hY3Rpb24gPT09ICdyZW5kZXInKVxyXG4gICAgICAgICAgICAmJiBCb29sZWFuKHNwZWMuc3ByaXRlPy50aWxlZCkgJiYgc3BlYy5maWdtYVR5cGUgPT09ICdFTExJUFNFJ1xyXG4gICAgICAgICAgICA/IHsgc2hvdWxkTWFzazogdHJ1ZSwgcmVhc29uOiAndGlsZWQtZWxsaXBzZS1zaGFwZScsIG1hc2tUeXBlOiAnZWxsaXBzZScgfVxyXG4gICAgICAgICAgICA6IHNraXAoJ25vLXRpbGVkLWVsbGlwc2UnKTtcclxuICAgIH1cclxuICAgIGlmIChzcGVjLmlzUm9vdCkgcmV0dXJuIHNraXAoJ2ltcG9ydC1yb290Jyk7XHJcbiAgICBpZiAoc3BlYy5hY3Rpb24gIT09ICdnZW5lcmF0ZScpIHJldHVybiBza2lwKCdub3QtZ2VuZXJhdGVkLWNvbnRhaW5lcicpO1xyXG4gICAgaWYgKHNwZWMuc3ByaXRlKSByZXR1cm4gc2tpcCgncmFzdGVyaXplZC1ub2RlJyk7XHJcbiAgICBpZiAoc3BlYy5raW5kID09PSAnbGFiZWwnIHx8IHNwZWMua2luZCA9PT0gJ3JpY2hUZXh0J1xyXG4gICAgICAgIHx8IFsnVEVYVCcsICdWRUNUT1InLCAnQk9PTEVBTl9PUEVSQVRJT04nLCAnU1RBUicsICdMSU5FJywgJ1JFR1VMQVJfUE9MWUdPTiddLmluY2x1ZGVzKHNwZWMuZmlnbWFUeXBlKSkge1xyXG4gICAgICAgIHJldHVybiBza2lwKCdub3QtY29udGFpbmVyJyk7XHJcbiAgICB9XHJcbiAgICBpZiAoIXNwZWMuY2xpcHNDb250ZW50KSByZXR1cm4gc2tpcCgnY2xpcC1jb250ZW50LWRpc2FibGVkJyk7XHJcbiAgICBpZiAoIXNwZWMuY2hpbGRyZW4ubGVuZ3RoKSByZXR1cm4gc2tpcCgnbm8tY2hpbGRyZW4nKTtcclxuICAgIC8vIEZpZ21hIGNsaXAgY29udGVudCBuZXZlciBjcmVhdGVzIGEgcnVudGltZSBtYXNrIG9uIHRoZSBpbXBvcnRlZCBjb250YWluZXIuXHJcbiAgICByZXR1cm4gc2tpcCgnY29udGFpbmVyLWNsaXBwaW5nLWRpc2FibGVkJyk7XHJcbn1cclxuXHJcbi8qKiBDb2NvcyAzLjgueCBpbnZva2VzIE1hc2sub25Mb2FkIG9ubHkgYWZ0ZXIgYWN0aXZhdGlvbiBpbiB0aGUgc2NlbmUgaGllcmFyY2h5LiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gc2V0TWFza1NoYXBlU2FmZWx5KG1hc2s6IGFueSwgdHlwZTogbnVtYmVyKTogdm9pZCB7XHJcbiAgICBpZiAobWFzay50eXBlID09PSB0eXBlICYmIG1hc2suaW52ZXJ0ZWQgPT09IGZhbHNlKSByZXR1cm47XHJcbiAgICBpZiAobWFzay5zdWJDb21wID09PSBudWxsKSB7XHJcbiAgICAgICAgLy8gMy44Ljcgc2VyaWFsaXplZCBmaWVsZHM6IHB1YmxpYyBzZXR0ZXJzIGNhbiBkZXJlZmVyZW5jZSBhIG51bGwgc3ViQ29tcC5cclxuICAgICAgICAvLyBTdG9yZSBjb25maWd1cmF0aW9uIGZvciB0aGUgbm9ybWFsIG9uTG9hZDsgbmV2ZXIgYWN0aXZhdGUgaGlkZGVuIG5vZGVzXHJcbiAgICAgICAgLy8gb3IgbWFudWFsbHkgaW52b2tlIGxpZmVjeWNsZSBtZXRob2RzIGp1c3QgdG8gaW5pdGlhbGl6ZSBhIHJlbmRlcmVyLlxyXG4gICAgICAgIGlmICghT2JqZWN0LnByb3RvdHlwZS5oYXNPd25Qcm9wZXJ0eS5jYWxsKG1hc2ssICdfdHlwZScpXHJcbiAgICAgICAgICAgIHx8ICFPYmplY3QucHJvdG90eXBlLmhhc093blByb3BlcnR5LmNhbGwobWFzaywgJ19pbnZlcnRlZCcpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignTWFzayDlsJrmnKrliJ3lp4vljJbkuJTlvJXmk47lrZfmrrXkuI3lhbzlrrnvvIzlt7LlgZzmraLphY3nva7vvJvor7fmo4Dmn6UgQ29jb3MgQ3JlYXRvciDniYjmnKzjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbWFzay5fdHlwZSA9IHR5cGU7XHJcbiAgICAgICAgbWFzay5faW52ZXJ0ZWQgPSBmYWxzZTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBpZiAobWFzay50eXBlICE9PSB0eXBlKSBtYXNrLnR5cGUgPSB0eXBlO1xyXG4gICAgaWYgKG1hc2suaW52ZXJ0ZWQgIT09IGZhbHNlKSBtYXNrLmludmVydGVkID0gZmFsc2U7XHJcbn1cclxuIl19