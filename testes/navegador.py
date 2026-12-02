"""Testes de interface com respostas HTTP controladas. Use Python Playwright e Chromium."""
import os
import re
from zipfile import ZipFile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOC_ID = "11111111-1111-4111-8111-111111111111"
PAY_ID = "22222222-2222-4222-8222-222222222222"


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def verify(browser, url, role, width):
    context = browser.new_context(viewport={"width": width, "height": 800})
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    changes = []
    recovery_requests = 0
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    documents = [
        dict(id=DOC_ID, doc=90001, tipo="CTe", em="2026-10-02", venc="2026-11-10",
             pgto=None, val=240.15, vei="ABC1D23", tomador="Cliente teste", cancelado=False),
        dict(id="33333333-3333-4333-8333-333333333333", doc=90002, tipo="CTe",
             em="2026-10-02", venc="2026-11-10", pgto=None, val=100, vei=None, cancelado=False),
    ]
    coefficients = [dict(veiculo=v, cc=100, ccd=3) for v in ("truck", "carreta", "pickup")]
    payments = [dict(id=PAY_ID, doc=90003, data="2026-11-10", valor=-37.50)]

    def api(route):
        nonlocal recovery_requests
        request = route.request
        path = urlparse(request.url).path
        headers = {"access-control-allow-origin": "*", "access-control-expose-headers": "content-range"}
        if request.method == "OPTIONS":
            route.fulfill(status=204, headers={
                "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
                "access-control-allow-headers": request.headers.get("access-control-request-headers", "*"),
            })
            return
        if path.endswith("/token"):
            body = request.post_data_json
            if body["password"] != "senha-fixture":
                route.fulfill(status=400, headers=headers, json={"error": "invalid_grant"})
                return
            data = {"access_token": "fixture", "expires_in": 3600, "user": {"app_metadata": {"novatrans_role": role}}}
        elif path.endswith("/logout"):
            data = {}
        elif path.endswith("/recover"):
            assert "redirect_to=" in request.url
            recovery_requests += 1
            if recovery_requests == 1:
                route.fulfill(status=429, headers=headers, json={"code": "over_email_send_rate_limit"})
                return
            data = {}
        elif path.endswith("/user"):
            data = {"app_metadata": {"novatrans_role": role}}
        elif path.endswith("/novatrans_audit_list"):
            data = []
        elif path.endswith("/antt_coeficientes") and request.method == "POST":
            assert role == "adm"
            assert "resolution=merge-duplicates" in request.headers.get("prefer", "")
            assert "on_conflict=veiculo" in request.url
            data = request.post_data_json
        elif path.endswith("/novatrans_sync"):
            assert role == "adm"
            batch = request.post_data_json["changes"]
            changes.extend(batch)
            data = [dict(change.get("data") or {}, id=change["id"] or DOC_ID) for change in batch]
        else:
            data = {"consolidado": documents, "pagamentos_oji": payments, "antt_coeficientes": coefficients}.get(path.rsplit("/", 1)[-1], [])
            if "range" in request.headers:
                offset = int(request.headers["range"].split("-")[0])
                headers["content-range"] = f"{offset}-{offset}/{len(data)}"
                data = data[offset:offset + 1]
        route.fulfill(json=data, headers=headers)

    page.route("**/auth/v1/**", api)
    page.route("**/rest/v1/**", api)
    page.goto(url)
    expect(page.locator("#nt-app")).to_have_attribute("inert", "")
    page.locator("#login-email").fill("fixture@example.test")
    page.get_by_role("button", name="Esqueci minha senha").click()
    expect(page.locator("#login-err")).to_contain_text("Muitas tentativas seguidas")
    expect(page.locator("#login-err")).to_contain_text("configure SMTP próprio")
    page.get_by_role("button", name="Esqueci minha senha").click()
    expect(page.locator("#login-err")).to_contain_text("receberá instruções")
    page.locator("#login-input").fill("incorreta")
    page.get_by_role("button", name="Entrar").click()
    expect(page.locator("#login-err")).to_contain_text("Acesso indisponível")
    page.locator("#login-input").fill("senha-fixture")
    page.locator("#login-input").press("Enter")
    expect(page.locator("#login-bg")).to_be_hidden()
    assert page.evaluate("CONS.length") == 2
    if width <= 700:
        page.locator(".nt-filtros-botao").click()
    expect(page.locator("#nt-mes")).to_have_value("2026-10")
    expect(page.locator("#nt-ano")).to_have_value("2026")
    page.locator("#nt-mes").select_option("2026")
    expect(page.locator("#nt-faturado-total")).to_contain_text("340,15")
    page.locator("#nt-cliente").select_option("cliente:Cliente teste")
    page.locator("#nt-situacoes .nt-situacao:not([disabled])").click()
    expect(page.locator("#nt-filtro-origem")).to_contain_text("Ano inteiro de 2026")
    expect(page.locator("#nt-filtro-origem")).to_contain_text("Cliente teste")
    expect(page.locator("#tbody-cons")).to_contain_text("90001")
    expect(page.locator("#tbody-cons")).not_to_contain_text("90002")
    page.get_by_role("button", name="Remover filtro do painel").click()
    expect(page.locator("#tbody-cons")).to_contain_text("90002")
    page.locator("#nt-tabs .tab", has_text="Início").click()
    page.locator("#nt-mes").select_option("2026-10")
    page.locator("#nt-cliente").select_option("todos")

    expect(page.locator("#nt-veiculos-linhas")).to_contain_text("ABC1D23")
    expect(page.locator("#nt-faturado-total")).to_contain_text("340,15")
    page.locator("#nt-cliente").select_option("cliente:Cliente teste")
    expect(page.locator("#nt-faturado-total")).to_contain_text("240,15")
    page.locator("#nt-cliente").select_option("todos")
    expect(page.locator("#nt-situacoes .nt-situacao")).to_have_count(2)
    if width <= 700:
        page.get_by_role("button", name="Mais", exact=True).click()
    page.locator(".tab", has_text="Dashboard").click()
    expect(page.locator("#dash-placas")).to_contain_text("ABC1D23")
    assert page.locator(".topbar").evaluate("(bar) => bar.scrollWidth <= bar.clientWidth + 2")
    page.evaluate("setTema('dark')")
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    for tab in ["Pagamentos Oji", "Relatório PDF", "Tabela de Frete", "Piso ANTT"]:
        if width <= 700 and tab != "Pagamentos Oji":
            page.get_by_role("button", name="Mais", exact=True).click()
        page.locator(".tab", has_text=tab).click()
        expect(page.locator(".page.active")).to_be_visible()
        if tab == "Relatório PDF":
            page.get_by_role("button", name=re.compile("visualizar", re.I)).click()
            expect(page.locator("#pdf-preview")).to_contain_text("90001")
        if tab == "Piso ANTT":
            expect(page.locator("#piso-cc-truck")).to_have_value("R$ 100,0000")
            page.locator("#piso-veiculo").select_option("truck")
            page.locator("#piso-km").fill("120")
            page.get_by_role("button", name=re.compile("Calcular piso")).click()
            expect(page.locator("#piso-resultado-cards")).to_contain_text("460,00")
            if role == "adm":
                page.locator("#btn-salvar-coef-piso").click()
                expect(page.locator("#msg-piso-coef")).to_contain_text("Coeficientes salvos")
    if width >= 769:
        with page.expect_download() as download:
            page.get_by_role("button", name="Excel", exact=True).click()
        with ZipFile(download.value.path()) as workbook:
            assert "xl/workbook.xml" in workbook.namelist()
    page.locator(".tab", has_text="CT-e e NFS-e").click()
    if role == "adm":
        if width <= 700:
            page.get_by_role("button", name="Mais", exact=True).click()
            page.get_by_role("button", name="Ferramentas", exact=True).click()
            page.locator("#dropdown-acoes-mobile").get_by_role("button", name="Auditoria").click()
        else:
            page.locator("#nt-audit-button").click()
        expect(page.locator("#nt-audit-content")).to_contain_text("Nenhuma alteração registrada.")
        page.keyboard.press("Escape")
        page.locator("tr", has_text="90001").locator(".vei-inp").fill("DEF1G23")
        page.locator("tr", has_text="90001").locator(".vei-ok").click()
        page.wait_for_function("document.getElementById('autosave-badge').textContent.includes('Sincronizado')")
        assert changes[-1]["data"]["vei"] == "DEF1G23"
        page.locator("tr", has_text="90001").locator(".btn-del").click()
        page.wait_for_function("!_syncEmCurso && _exclusoes.consolidado.size===0")
        assert changes[-1]["operation"] == "delete"
    else:
        expect(page.locator("#nt-audit-button")).to_be_hidden()
        expect(page.locator(".tab", has_text="Importar")).to_be_hidden()
        expect(page.locator("tr", has_text="90001").locator(".vei-inp")).to_have_attribute("readonly", "")
        assert not changes
    if width <= 700:
        page.get_by_role("button", name="Mais", exact=True).click()
    page.get_by_role("button", name="Sair", exact=True).click()
    expect(page.locator("#login-bg")).to_be_visible()
    page.goto(url+"#error=access_denied&error_code=otp_expired&error_description=expired")
    expect(page.locator("#login-err")).to_contain_text("expirou ou já foi usado")
    assert "error_code" not in page.url
    page.goto(url+"#access_token=fixture&type=recovery")
    expect(page.get_by_role("heading", name="Definir nova senha")).to_be_visible()
    assert "access_token" not in page.url
    page.locator("#nova-senha").fill("abcde")
    page.locator("#confirmar-senha").fill("abcde")
    assert not page.locator("#nova-senha").evaluate("(input) => input.checkValidity()")
    page.locator("#nova-senha").fill("abc123")
    page.locator("#confirmar-senha").fill("abc123")
    assert page.locator("#nova-senha").evaluate("(input) => input.checkValidity()")
    page.get_by_role("button", name="Salvar senha").click()
    expect(page.locator("#login-err")).to_contain_text("Senha definida")
    assert not errors, errors
    context.close()
    print(f"Interface {role}, {width}px: OK")


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=ROOT))
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE"), args=["--no-sandbox"])
        for role, width in [("adm", 1440), ("adm", 360), ("consulta", 360)]:
            verify(browser, f"http://127.0.0.1:{server.server_port}", role, width)
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
