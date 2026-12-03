/* Eutha 工具箱 - 示例脚本：自检 + 文档信息 */
#target illustrator

(function () {
    var ver = app.version;
    var docs = app.documents.length;
    var msg = "工具箱自检通过\n\nIllustrator: " + ver + "\n打开的文档数: " + docs;

    if (docs > 0) {
        var doc = app.activeDocument;
        msg += "\n当前文档: " + doc.name;
        msg += "\n选中对象: " + doc.selection.length;
        try {
            var b = doc.visibleBounds;
            msg += "\n画布尺寸: " + Math.round(b[2] - b[0]) + " x " + Math.round(b[1] - b[3]) + " pt";
        } catch (e) {}
    } else {
        msg += "\n\n（没有打开的文档，脚本仍可正常执行。）";
    }

    alert(msg);
})();
