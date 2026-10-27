"""halo_mail testleri: sahte IMAP/SMTP ve onay ucu ile (ag yok)."""

from __future__ import annotations

import json

import halo_mail as hm
import pytest

RAW = (
    b"From: =?utf-8?q?Ay=C5=9Fe?= <ayse@example.com>\r\nTo: umut@example.com\r\n"
    b"Subject: =?utf-8?q?Toplant=C4=B1?=\r\nDate: Mon, 26 Oct 2026 10:00:00 +0300\r\n"
    b"Message-ID: <m1@example.com>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n"
    b"<html><style>x{}</style><p>Yarin saat <b>10</b>'da.</p><script>alert(1)</script></html>"
)


class FakeImap:
    searched: list = []

    def __init__(self, host, port, ssl_context=None, timeout=None):
        self.host, self.port = host, port
        self.literal = None

    def login(self, user, pw):
        if pw != "dogru":
            raise hm.imaplib.IMAP4.error("AUTHENTICATIONFAILED")

    def logout(self):
        pass

    def select(self, folder, readonly=False):
        assert readonly
        return ("OK", [b"2"])

    def list(self):
        return ("OK", [b'(\\HasNoChildren) "/" "INBOX"', b'(\\HasNoChildren) "/" "[Gmail]/Sent"'])

    def uid(self, cmd, *args):
        if cmd == "SEARCH":
            FakeImap.searched.append((args, self.literal))
            return ("OK", [b"1 2"])
        if "HEADER.FIELDS" in args[1]:
            flags = b"2 (UID 2 FLAGS (\\Seen))" if args[0] == b"2" else b"1 (UID 1 FLAGS ())"
            return ("OK", [(flags, RAW.split(b"\r\nContent-Type")[0] + b"\r\n\r\n"), b")"])
        return ("OK", [(b"2 (BODY[] {1}", RAW), b")"])


class FakeSmtp:
    sent: list = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port = host, port

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, context=None):
        pass

    def login(self, user, pw):
        if pw != "dogru":
            raise hm.smtplib.SMTPAuthenticationError(535, b"no")

    def send_message(self, msg):
        FakeSmtp.sent.append(msg)

    def quit(self):
        pass


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("HALO_MAIL_ADDR", "umut@example.com")
    monkeypatch.setenv("HALO_MAIL_PASS", "dogru")
    monkeypatch.setenv("HALO_MAIL_IMAP", "imap.gmail.com:993")
    monkeypatch.setenv("HALO_MAIL_SMTP", "smtp.gmail.com:587")
    monkeypatch.setenv("HALO_APPROVAL_TOKEN", "tok")
    monkeypatch.setattr(hm.imaplib, "IMAP4_SSL", FakeImap)
    monkeypatch.setattr(hm.smtplib, "SMTP", FakeSmtp)
    monkeypatch.setattr(hm.smtplib, "SMTP_SSL", FakeSmtp)
    FakeSmtp.sent.clear()
    FakeImap.searched.clear()


def test_hostport_and_missing_env(monkeypatch):
    assert hm._hostport("imap.x.com:143", 993) == ("imap.x.com", 143)
    assert hm._hostport("imap.x.com", 993) == ("imap.x.com", 993)
    monkeypatch.delenv("HALO_MAIL_PASS")
    with pytest.raises(RuntimeError, match="ayarlanmamis"):
        hm._env("HALO_MAIL_PASS")


def test_list_marks_untrusted_and_unread():
    r = hm.mail_list(limit=5)
    assert r["note"] == hm.UNTRUSTED and r["total"] == 2
    assert [m["uid"] for m in r["mails"]] == ["2", "1"]
    assert r["mails"][0]["subject"] == "Toplantı" and r["mails"][0]["unread"] is False
    assert r["mails"][1]["unread"] is True
    assert "Ayşe" in r["mails"][0]["from"]


def test_search_uses_gmail_raw_with_utf8_literal(monkeypatch):
    hm.mail_search("toplantı")
    args, literal = FakeImap.searched[-1]
    assert "X-GM-RAW" in args and literal == "toplantı".encode()
    monkeypatch.setenv("HALO_MAIL_IMAP", "imap.yandex.com")
    hm.mail_search("x")
    assert "TEXT" in FakeImap.searched[-1][0]


def test_read_strips_html_and_scripts():
    r = hm.mail_read("2")
    assert r["subject"] == "Toplantı" and r["message_id"] == "<m1@example.com>"
    assert "alert" not in r["body"] and "x{}" not in r["body"]
    assert "Yarin saat 10 'da." in r["body"]
    with pytest.raises(ValueError):
        hm.mail_read("1; DELETE")


def test_folders():
    assert hm.mail_folders() == ["INBOX", "[Gmail]/Sent"]


def test_send_requires_approval(monkeypatch):
    monkeypatch.setattr(hm, "_approve", lambda t, d: False)
    assert "GONDERILMEDI" in hm.mail_send("a@b.com", "Selam", "Merhaba")
    assert FakeSmtp.sent == []
    with pytest.raises(ValueError):
        hm.mail_send("gecersiz", "x", "y")


def test_send_after_approval(monkeypatch):
    asked = {}
    monkeypatch.setattr(hm, "_approve", lambda t, d: asked.update(t=t, d=d) or True)
    out = hm.mail_send("Ali <ali@b.com>", "Selam", "Merhaba\n\nAli", in_reply_to="<m1@x>")
    assert out == "Mail gonderildi: ali@b.com"
    assert "ali@b.com" in asked["t"] and "Konu: Selam" in asked["d"]
    msg = FakeSmtp.sent[0]
    assert msg["In-Reply-To"] == "<m1@x>" and msg["From"] == "umut@example.com"
    monkeypatch.setenv("HALO_MAIL_SMTP", "smtp.yandex.com:465")
    hm.mail_send("a@b.com", "s", "b")
    assert len(FakeSmtp.sent) == 2


def test_approve_posts_to_halo(monkeypatch):
    seen = {}

    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"approved": True}).encode()

    def fake_urlopen(req, timeout=None):
        seen["auth"] = req.headers["Authorization"]
        seen["body"] = json.loads(req.data)
        return Resp()

    monkeypatch.setattr(hm.urllib.request, "urlopen", fake_urlopen)
    assert hm._approve("T", "D") is True
    assert seen == {"auth": "Bearer tok", "body": {"title": "T", "detail": "D"}}
    monkeypatch.setenv("HALO_APPROVAL_TOKEN", "")
    assert hm._approve("T", "D") is False

    def boom(req, timeout=None):
        raise OSError("kapali")

    monkeypatch.setenv("HALO_APPROVAL_TOKEN", "tok")
    monkeypatch.setattr(hm.urllib.request, "urlopen", boom)
    assert hm._approve("T", "D") is False


@pytest.mark.parametrize("recipient", ["a@b.com, hidden@b.com", "a@b.com\nBcc: x@b.com"])
def test_rejects_extra_recipients_before_approval(monkeypatch, recipient):
    def unexpected(*args):
        pytest.fail("Gecersiz alici onaya ulasmamali")

    monkeypatch.setattr(hm, "_approve", unexpected)
    with pytest.raises(ValueError):
        hm.mail_send(recipient, "Test", "Body")
    assert FakeSmtp.sent == []


def test_approval_contains_full_body_and_exact_recipient(monkeypatch):
    body = "Satir\n" * 150 + "SON BOLUM"
    asked = {}
    monkeypatch.setattr(hm, "_approve", lambda t, d: asked.update(detail=d) or True)
    hm.mail_send("Ali <ali@example.com>", "Konu", body)
    assert body in asked["detail"]
    assert "Alici: ali@example.com" in asked["detail"]
    assert str(FakeSmtp.sent[0]["To"]) == "ali@example.com"


def test_oversized_approval_never_contacts_smtp():
    with pytest.raises(ValueError, match="16 KiB"):
        hm.mail_send("a@example.com", "Konu", "x" * 17000)
    assert FakeSmtp.sent == []


def test_check_reports_login_results(monkeypatch, capsys):
    assert hm.check() == 0 and "OK" in capsys.readouterr().out
    monkeypatch.setenv("HALO_MAIL_PASS", "yanlis")
    assert hm.check() == 1 and "IMAP girisi reddedildi" in capsys.readouterr().out
    monkeypatch.setenv("HALO_MAIL_SMTP", "smtp.yandex.com:465")
    monkeypatch.setattr(hm, "_imap", lambda: FakeImap("h", 1))
    assert hm.check() == 1 and "SMTP girisi reddedildi" in capsys.readouterr().out
    monkeypatch.delenv("HALO_MAIL_SMTP")
    assert hm.check() == 1 and "Baglanti hatasi" in capsys.readouterr().out
