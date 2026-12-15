#!/usr/bin/env python3
"""
Membangun jmeter/rencana.jmx (Apache JMeter 5.6.x).
File .jmx sudah disertakan; skrip ini hanya untuk membangun ulang bila skenario diubah.

Skenario (komposisi beban diatur lewat jumlah thread per Thread Group, lihat run_load.sh):
  S1 Login           -> POST /api/auth/login (mahasiswa, tiap iterasi)                     ~10%
  S2 Cari KRS        -> GET  /api/krs?filter... + halaman berikutnya (staf BAA)            ~60%
  S3 Laporan         -> GET  /api/laporan/ringkasan?semester= (pimpinan)                   ~15%
  S4 Tulis KRS       -> GET penawaran -> POST /api/krs (ambil) -> DELETE /api/krs/{id}     ~15%
Semua parameter bisa diubah dari CLI: -Jhost= -Jport= -Jt_login= -Jt_cari= -Jt_laporan= -Jt_tulis=
  -Jrampup= -Jduration= -Jthink_min= -Jthink_range=
"""
import os
from xml.sax.saxutils import escape

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rencana.jmx")


def s(name, val):
    return f'<stringProp name="{name}">{escape(str(val))}</stringProp>'


def b(name, val):
    return f'<boolProp name="{name}">{"true" if val else "false"}</boolProp>'


def node(xml, children=()):
    return xml + "\n<hashTree>\n" + "\n".join(children) + "\n</hashTree>"


def arguments(pairs):
    items = "".join(
        f'<elementProp name="{escape(k)}" elementType="Argument">{s("Argument.name", k)}{s("Argument.value", v)}'
        f'{s("Argument.metadata", "=")}</elementProp>' for k, v in pairs)
    return items


def http_defaults():
    return node(
        '<ConfigTestElement guiclass="HttpDefaultsGui" testclass="ConfigTestElement" testname="HTTP Request Defaults" enabled="true">'
        '<elementProp name="HTTPsampler.Arguments" elementType="Arguments" guiclass="HTTPArgumentsPanel" testclass="Arguments" '
        'testname="User Defined Variables" enabled="true"><collectionProp name="Arguments.arguments"/></elementProp>'
        + s("HTTPSampler.domain", "${host}") + s("HTTPSampler.port", "${port}") + s("HTTPSampler.protocol", "${protocol}")
        + s("HTTPSampler.contentEncoding", "UTF-8") + s("HTTPSampler.connect_timeout", "5000")
        + s("HTTPSampler.response_timeout", "30000") + s("HTTPSampler.implementation", "HttpClient4")
        + "</ConfigTestElement>")


def headers(name, pairs):
    hs = "".join(f'<elementProp name="" elementType="Header">{s("Header.name", k)}{s("Header.value", v)}</elementProp>'
                 for k, v in pairs)
    return node(f'<HeaderManager guiclass="HeaderPanel" testclass="HeaderManager" testname="{escape(name)}" enabled="true">'
                f'<collectionProp name="HeaderManager.headers">{hs}</collectionProp></HeaderManager>')


def csv(name, filename, variables, share="shareMode.all"):
    return node(
        f'<CSVDataSet guiclass="TestBeanGUI" testclass="CSVDataSet" testname="{escape(name)}" enabled="true">'
        + s("delimiter", ",") + s("fileEncoding", "UTF-8") + s("filename", filename) + b("ignoreFirstLine", True)
        + b("quotedData", False) + b("recycle", True) + s("shareMode", share) + b("stopThread", False)
        + s("variableNames", variables) + "</CSVDataSet>")


def timer():
    return node(
        '<UniformRandomTimer guiclass="UniformRandomTimerGui" testclass="UniformRandomTimer" testname="Think time (acak)" enabled="true">'
        + s("ConstantTimer.delay", "${__P(think_min,1000)}") + s("RandomTimer.range", "${__P(think_range,2000)}")
        + "</UniformRandomTimer>")


def assert_code(code):
    return node(
        f'<ResponseAssertion guiclass="AssertionGui" testclass="ResponseAssertion" testname="Kode HTTP = {code}" enabled="true">'
        f'<collectionProp name="Asserion.test_strings"><stringProp name="{code}">{code}</stringProp></collectionProp>'
        + s("Assertion.custom_message", f"Kode HTTP bukan {code}") + s("Assertion.test_field", "Assertion.response_code")
        + b("Assertion.assume_success", False) + '<intProp name="Assertion.test_type">8</intProp></ResponseAssertion>')


def assert_json(path, expected=None, name=None):
    return node(
        f'<JSONPathAssertion guiclass="JSONPathAssertionGui" testclass="JSONPathAssertion" '
        f'testname="{escape(name or ("JSON " + path))}" enabled="true">'
        + s("JSON_PATH", path) + s("EXPECTED_VALUE", expected if expected is not None else "")
        + b("JSONVALIDATION", expected is not None) + b("EXPECT_NULL", False) + b("INVERT", False) + b("ISREGEX", False)
        + "</JSONPathAssertion>")


def extract(var, path, match="1", default="NOT_FOUND"):
    return node(
        f'<JSONPostProcessor guiclass="JSONPostProcessorGui" testclass="JSONPostProcessor" testname="Ambil {var}" enabled="true">'
        + s("JSONPostProcessor.referenceNames", var) + s("JSONPostProcessor.jsonPathExprs", path)
        + s("JSONPostProcessor.match_numbers", match) + s("JSONPostProcessor.defaultValues", default)
        + "</JSONPostProcessor>")


def sampler(label, method, path, body=None, params=(), children=()):
    if body is not None:
        args = ('<elementProp name="HTTPsampler.Arguments" elementType="Arguments"><collectionProp name="Arguments.arguments">'
                '<elementProp name="" elementType="HTTPArgument">' + b("HTTPArgument.always_encode", False)
                + s("Argument.value", body) + s("Argument.metadata", "=") + "</elementProp></collectionProp></elementProp>")
        raw = b("HTTPSampler.postBodyRaw", True)
    else:
        items = "".join(
            f'<elementProp name="{k}" elementType="HTTPArgument">' + b("HTTPArgument.always_encode", True)
            + s("Argument.value", v) + s("Argument.metadata", "=") + b("HTTPArgument.use_equals", True)
            + s("Argument.name", k) + "</elementProp>" for k, v in params)
        args = ('<elementProp name="HTTPsampler.Arguments" elementType="Arguments" guiclass="HTTPArgumentsPanel" '
                f'testclass="Arguments" testname="User Defined Variables" enabled="true"><collectionProp name="Arguments.arguments">{items}'
                '</collectionProp></elementProp>')
        raw = ""
    xml = (f'<HTTPSamplerProxy guiclass="HttpTestSampleGui" testclass="HTTPSamplerProxy" testname="{escape(label)}" enabled="true">'
           + raw + args + s("HTTPSampler.path", path) + s("HTTPSampler.method", method)
           + b("HTTPSampler.follow_redirects", True) + b("HTTPSampler.auto_redirects", False)
           + b("HTTPSampler.use_keepalive", True) + b("HTTPSampler.DO_MULTIPART_POST", False)
           + "</HTTPSamplerProxy>")
    return node(xml, children)


def once(children):
    return node('<OnceOnlyController guiclass="OnceOnlyControllerGui" testclass="OnceOnlyController" '
                'testname="Login sekali per thread" enabled="true"/>', children)


def if_ctrl(name, cond, children):
    return node(f'<IfController guiclass="IfControllerPanel" testclass="IfController" testname="{escape(name)}" enabled="true">'
                + s("IfController.condition", cond) + b("IfController.evaluateAll", False)
                + b("IfController.useExpression", True) + "</IfController>", children)


def thread_group(name, prop, default, children):
    xml = (f'<ThreadGroup guiclass="ThreadGroupGui" testclass="ThreadGroup" testname="{escape(name)}" enabled="true">'
           + s("ThreadGroup.on_sample_error", "continue")
           + '<elementProp name="ThreadGroup.main_controller" elementType="LoopController" guiclass="LoopControlPanel" '
             'testclass="LoopController" testname="Loop Controller" enabled="true">'
           + b("LoopController.continue_forever", False) + '<intProp name="LoopController.loops">-1</intProp></elementProp>'
           + s("ThreadGroup.num_threads", f"${{__P({prop},{default})}}") + s("ThreadGroup.ramp_time", "${__P(rampup,60)}")
           + b("ThreadGroup.scheduler", True) + s("ThreadGroup.duration", "${__P(duration,300)}")
           + s("ThreadGroup.delay", "0") + b("ThreadGroup.same_user_on_next_iteration", True) + "</ThreadGroup>")
    return node(xml, children)


def login(label, user_var, pass_var):
    return sampler(label, "POST", "/api/auth/login",
                   body='{"username":"${%s}","password":"${%s}"}' % (user_var, pass_var),
                   children=[assert_code(200), extract("token", "$.token")])


AUTH = headers("Header Authorization", [("Authorization", "Bearer ${token}")])
D = "${__P(datadir,data)}"

tg_login = thread_group("S1 Login mahasiswa", "t_login", 2, [
    csv("CSV akun mahasiswa", f"{D}/mahasiswa_login.csv", "nim,password"),
    timer(),
    sampler("S1 Login", "POST", "/api/auth/login", body='{"username":"${nim}","password":"${password}"}',
            children=[assert_code(200), assert_json("$.token", name="Token ada")]),
])

tg_cari = thread_group("S2 Pencarian KRS (tabel besar)", "t_cari", 6, [
    csv("CSV akun staf", f"{D}/staf.csv", "s_user,s_pass"),
    csv("CSV kata kunci pencarian", f"{D}/cari.csv", "c_nim,c_nama,c_kode_mk,c_semester,c_prodi,c_nilai"),
    AUTH, timer(),
    once([login("S2 Login staf", "s_user", "s_pass")]),
    sampler("S2 Cari KRS", "GET", "/api/krs", params=[
        ("nim", "${c_nim}"), ("nama", "${c_nama}"), ("kode_mk", "${c_kode_mk}"), ("semester", "${c_semester}"),
        ("prodi", "${c_prodi}"), ("nilai_huruf", "${c_nilai}"), ("limit", "20")],
        children=[assert_code(200), assert_json("$.ok", "true", "ok = true"), extract("next_before", "$.next_before")]),
    if_ctrl("Ada halaman berikutnya?", '${__jexl3("${next_before}" != "NOT_FOUND" && "${next_before}" != "null")}', [
        sampler("S2 Cari KRS halaman 2", "GET", "/api/krs", params=[
            ("nim", "${c_nim}"), ("nama", "${c_nama}"), ("kode_mk", "${c_kode_mk}"), ("semester", "${c_semester}"),
            ("prodi", "${c_prodi}"), ("nilai_huruf", "${c_nilai}"), ("before", "${next_before}"), ("limit", "20")],
            children=[assert_code(200), assert_json("$.ok", "true", "ok = true")]),
    ]),
])

tg_lap = thread_group("S3 Laporan / agregasi", "t_laporan", 2, [
    csv("CSV akun pimpinan", f"{D}/pimpinan.csv", "p_user,p_pass"),
    csv("CSV semester laporan", f"{D}/laporan_semester.csv", "l_semester"),
    AUTH, timer(),
    once([login("S3 Login pimpinan", "p_user", "p_pass")]),
    sampler("S3 Laporan ringkasan", "GET", "/api/laporan/ringkasan", params=[("semester", "${l_semester}")],
            children=[assert_code(200), assert_json("$.per_prodi", name="per_prodi ada")]),
])

tg_tulis = thread_group("S4 Transaksi tulis KRS", "t_tulis", 2, [
    csv("CSV akun mahasiswa (lunas, belum isi KRS)", f"{D}/mahasiswa_tulis.csv", "w_nim,w_pass"),
    AUTH, timer(),
    once([login("S4 Login mahasiswa", "w_nim", "w_pass")]),
    sampler("S4 Lihat penawaran", "GET", "/api/kelas/penawaran", params=[("tersedia", "1")],
            children=[assert_code(200), extract("id_kelas", "$.data[*].id_kelas", match="0")]),
    if_ctrl("Ada kelas tersedia?", '${__jexl3("${id_kelas}" != "NOT_FOUND")}', [
        sampler("S4 Ambil KRS (POST)", "POST", "/api/krs", body='{"id_kelas":${id_kelas}}',
                children=[assert_code(201), extract("id_krs", "$.id_krs")]),
        if_ctrl("Ambil berhasil?", '${__jexl3("${id_krs}" != "NOT_FOUND")}', [
            sampler("S4 Batal KRS (DELETE)", "DELETE", "/api/krs/${id_krs}", children=[assert_code(200)]),
        ]),
    ]),
])

listeners = [
    node('<ResultCollector guiclass="SummaryReport" testclass="ResultCollector" testname="Summary Report (GUI saja)" enabled="false">'
         + b("ResultCollector.error_logging", False) + s("filename", "") + "</ResultCollector>"),
    node('<ResultCollector guiclass="ViewResultsFullVisualizer" testclass="ResultCollector" testname="View Results Tree (debug)" enabled="false">'
         + b("ResultCollector.error_logging", True) + s("filename", "") + "</ResultCollector>"),
]

plan = node(
    '<TestPlan guiclass="TestPlanGui" testclass="TestPlan" testname="SIA-KRS - Load &amp; Stress Test (Kelompok 6)" enabled="true">'
    + s("TestPlan.comments", "Jalankan non-GUI: jmeter -n -t rencana.jmx -l hasil.jtl -e -o laporan_html (lihat run_load.sh)")
    + b("TestPlan.functional_mode", False) + b("TestPlan.tearDown_on_shutdown", True)
    + b("TestPlan.serialize_threadgroups", False)
    + '<elementProp name="TestPlan.user_defined_variables" elementType="Arguments" guiclass="ArgumentsPanel" '
      'testclass="Arguments" testname="User Defined Variables" enabled="true"><collectionProp name="Arguments.arguments">'
    + arguments([("host", "${__P(host,localhost)}"), ("port", "${__P(port,8080)}"), ("protocol", "${__P(protocol,http)}")])
    + "</collectionProp></elementProp></TestPlan>",
    [http_defaults(), headers("Header JSON", [("Content-Type", "application/json"), ("Accept", "application/json")]),
     tg_login, tg_cari, tg_lap, tg_tulis, *listeners])

xml = ('<?xml version="1.0" encoding="UTF-8"?>\n<jmeterTestPlan version="1.2" properties="5.0" jmeter="5.6.3">\n<hashTree>\n'
       + plan + "\n</hashTree>\n</jmeterTestPlan>\n")
with open(OUT, "w", encoding="utf-8") as f:
    f.write(xml)
print("ditulis:", OUT)
