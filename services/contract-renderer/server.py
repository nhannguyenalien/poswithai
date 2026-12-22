import hmac
import io
import json
import os
import re
import secrets
import subprocess
import tempfile
import zipfile
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from xml.dom import minidom

MAX_INPUT = 6 * 1024 * 1024
MAX_PDF = 25 * 1024 * 1024
WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
PART = re.compile(r"word/(document|header[0-9]+|footer[0-9]+)\.xml")
FIELD = re.compile(r"\{\{([a-z][a-z0-9_]{0,47})\}\}")


def transform(source, values=None):
    fields = {}
    output = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(source)) as document:
        names = document.namelist()
        if "word/document.xml" not in names or "[Content_Types].xml" not in names:
            raise ValueError("Tệp không phải mẫu Word .docx")
        if len(set(names)) != len(names) or len(names) > 500 or sum(f.file_size for f in document.infolist()) > 40 * 1024 * 1024:
            raise ValueError("Mẫu Word vượt quá giới hạn xử lý")
        with zipfile.ZipFile(output, mode="w", compression=zipfile.ZIP_DEFLATED) as rendered:
            for name in names:
                data = document.read(name)
                if name.lower().endswith(".rels"):
                    relationships = parse_xml(data)
                    for relation in list(relationships.documentElement.childNodes):
                        if relation.nodeType == relation.ELEMENT_NODE and relation.getAttribute("TargetMode").lower() == "external":
                            relation.parentNode.removeChild(relation)
                    data = relationships.toxml(encoding="utf-8")
                if PART.fullmatch(name):
                    xml = parse_xml(data)
                    for paragraph in xml.getElementsByTagNameNS(WORD, "p"):
                        # Word can split a placeholder across text runs.
                        runs = [node for node in paragraph.getElementsByTagNameNS(WORD, "t") if containing_paragraph(node) is paragraph]
                        texts = ["".join(child.data for child in node.childNodes if child.nodeType == child.TEXT_NODE) for node in runs]
                        matches = list(FIELD.finditer("".join(texts)))
                        for match in matches:
                            fields[match[1]] = None
                        if values is not None and matches:
                            for match in reversed(matches):
                                replace_span(texts, match.start(), match.end(), values[match[1]])
                            for node, value in zip(runs, texts):
                                while node.firstChild:
                                    node.removeChild(node.firstChild)
                                node.setAttribute("xml:space", "preserve")
                                node.appendChild(xml.createTextNode(value))
                    data = xml.toxml(encoding="utf-8")
                rendered.writestr(name, data)
    if len(fields) > 40 or not fields:
        raise ValueError("Mẫu Word cần từ 1 đến 40 trường dạng {{ten_truong}}")
    return list(fields), output.getvalue()


def parse_xml(data):
    if b"\x00" in data or re.search(br"<!\s*(DOCTYPE|ENTITY)", data, re.I):
        raise ValueError("XML trong mẫu Word không được hỗ trợ")
    return minidom.parseString(data)


def containing_paragraph(node):
    while node is not None:
        if node.namespaceURI == WORD and node.localName == "p":
            return node
        node = node.parentNode
    return None


def replace_span(texts, start, end, value):
    offset = 0
    for index, text in enumerate(texts):
        limit = offset + len(text)
        if start < limit and end > offset:
            prefix = text[:max(start - offset, 0)]
            suffix = text[min(end - offset, len(text)):]
            texts[index] = prefix + (value if start >= offset else "") + suffix
        offset = limit
        if offset >= end:
            break


def render_pdf(docx):
    with tempfile.TemporaryDirectory() as directory:
        folder = Path(directory)
        (folder / "contract.docx").write_bytes(docx)
        profile = folder / "profile" / "user"
        profile.mkdir(parents=True)
        (profile / "registrymodifications.xcu").write_text(
            '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
            '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
            '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>'
            '</item></oor:items>', encoding="utf-8")
        subprocess.run(["soffice", f"-env:UserInstallation={(folder / 'profile').as_uri()}",
                        "--headless", "--convert-to", "pdf:writer_pdf_Export",
                        "--outdir", directory, str(folder / "contract.docx")],
                       check=True, timeout=35, capture_output=True)
        pdf = folder / "contract.pdf"
        if not pdf.is_file() or pdf.stat().st_size > MAX_PDF:
            raise ValueError("Không tạo được PDF trong giới hạn dung lượng")
        return pdf.read_bytes()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, payload, content_type="application/json"):
        body = json.dumps(payload).encode() if content_type == "application/json" else payload
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        secret = os.environ.get("CONTRACT_RENDERER_SECRET", "")
        supplied = self.headers.get("Authorization", "")
        if not secret or not hmac.compare_digest(supplied.encode(), f"Bearer {secret}".encode()):
            return self.reply(401, {"error": "Unauthorized"})
        if self.path not in ("/inspect", "/render", "/package"):
            return self.reply(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= MAX_INPUT:
                return self.reply(413, {"error": "Mẫu Word vượt quá giới hạn"})
            content_type = self.headers.get("Content-Type", "")
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + self.rfile.read(length))
            parts = {part.get_param("name", header="Content-Disposition"): part.get_payload(decode=True)
                     for part in message.iter_parts()}
            values = json.loads(parts["fields"]) if self.path != "/inspect" else None
            fields, docx = transform(parts["file"], values)
            if values is None:
                return self.reply(200, {"fields": fields})
            pdf = render_pdf(docx)
            if self.path == "/package":
                boundary = secrets.token_hex(24)
                docx_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                body = (
                    f'--{boundary}\r\nContent-Disposition: form-data; name="docx"; filename="contract.docx"\r\n'
                    f'Content-Type: {docx_type}\r\n\r\n'.encode() + docx +
                    f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="pdf"; filename="contract.pdf"\r\n'
                    f'Content-Type: application/pdf\r\n\r\n'.encode() + pdf +
                    f'\r\n--{boundary}--\r\n'.encode()
                )
                return self.reply(200, body, f"multipart/form-data; boundary={boundary}")
            return self.reply(200, pdf, "application/pdf")
        except (ValueError, KeyError, zipfile.BadZipFile) as error:
            return self.reply(422, {"error": str(error)})
        except Exception:
            return self.reply(502, {"error": "Không thể xử lý mẫu Word"})


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
