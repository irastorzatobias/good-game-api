// Ayudante de escritura para probar en Mac o Linux con wine: corre un script de FoxPro con EXECSCRIPT en el driver
// oficial (VFPOLEDB), como vfp-helper.ps1 en Windows. Wine no trae un ADO completo ni PowerShell con OleDb, así que
// este programa habla OLE DB directo. Lo compila y lo deja en el prefijo scripts/wine/preparar.sh.
//
// Uso: vfp-host.exe <carpeta de datos> <archivo con el script>
// Salida (una línea): OK:<lo que devuelve el script con RETURN>  |  ERR:<etapa> 0x<HRESULT> <descripción>
//
// Las rutas tienen que ser cortas (C:\gg\datos): con rutas largas de la unidad Z: el driver no abre la carpeta.

#define COBJMACROS
#include <windows.h>
#include <oledb.h>
#include <stdio.h>
#include <wchar.h>

// Sin libs extra de mingw: los GUID que no trae libuuid.
static const GUID DIALECTO = {0xc8b521fb, 0x5cf3, 0x11ce, {0xad, 0xe5, 0x00, 0xaa, 0x00, 0x44, 0x77, 0x3d}};
static const GUID PROPS_DBINIT = {0xc8b522bc, 0x5cf3, 0x11ce, {0xad, 0xe5, 0x00, 0xaa, 0x00, 0x44, 0x77, 0x3d}};

static void falla(const char *etapa, HRESULT hr) {
  IErrorInfo *ei = NULL;
  BSTR d = NULL;
  if (GetErrorInfo(0, &ei) == S_OK && ei) IErrorInfo_GetDescription(ei, &d);
  printf("ERR:%s 0x%08lx %ls\n", etapa, (unsigned long)hr, d ? d : L"");
  exit(1);
}

int wmain(int argc, wchar_t **argv) {
  if (argc < 3) {
    printf("ERR:uso vfp-host.exe <carpeta> <script>\n");
    return 2;
  }
  HRESULT hr = CoInitialize(NULL);
  CLSID cls;
  IDBInitialize *dbi;
  IDBProperties *pr;
  IDBCreateSession *cs;
  IDBCreateCommand *cc;
  ICommandText *ct;
  IRowset *rs = NULL;

  if (FAILED(hr = CLSIDFromProgID(L"VFPOLEDB.1", &cls))) falla("driver VFPOLEDB no instalado", hr);
  if (FAILED(hr = CoCreateInstance(&cls, NULL, CLSCTX_INPROC_SERVER, &IID_IDBInitialize, (void **)&dbi))) falla("crear", hr);
  if (FAILED(hr = IDBInitialize_QueryInterface(dbi, &IID_IDBProperties, (void **)&pr))) falla("propiedades", hr);
  DBPROP p = {0};
  p.dwPropertyID = DBPROP_INIT_DATASOURCE;
  p.dwOptions = DBPROPOPTIONS_REQUIRED;
  VariantInit(&p.vValue);
  p.vValue.vt = VT_BSTR;
  p.vValue.bstrVal = SysAllocString(argv[1]);
  DBPROPSET ps = {&p, 1, PROPS_DBINIT};
  if (FAILED(hr = IDBProperties_SetProperties(pr, 1, &ps))) falla("carpeta", hr);
  if (FAILED(hr = IDBInitialize_Initialize(dbi))) falla("abrir carpeta", hr);
  if (FAILED(hr = IDBInitialize_QueryInterface(dbi, &IID_IDBCreateSession, (void **)&cs))) falla("sesion", hr);
  if (FAILED(hr = IDBCreateSession_CreateSession(cs, NULL, &IID_IDBCreateCommand, (IUnknown **)&cc))) falla("sesion", hr);
  if (FAILED(hr = IDBCreateCommand_CreateCommand(cc, NULL, &IID_ICommandText, (IUnknown **)&ct))) falla("comando", hr);

  // El script se lee del archivo dentro del driver: no hay que pasarlo como parámetro ni escaparlo.
  wchar_t sql[1024];
  swprintf(sql, 1024, L"EXECSCRIPT(FILETOSTR('%ls'))", argv[2]);
  if (FAILED(hr = ICommandText_SetCommandText(ct, &DIALECTO, sql))) falla("comando", hr);
  if (FAILED(hr = ICommandText_Execute(ct, NULL, &IID_IRowset, NULL, NULL, (IUnknown **)&rs))) falla("ejecutar", hr);
  if (!rs) {
    printf("OK:\n");
    return 0;
  }

  // Una fila, una columna: lo que devolvió el script.
  IAccessor *ac;
  HACCESSOR h;
  DBBINDING b = {0};
  b.iOrdinal = 1;
  b.obStatus = 0;
  b.obLength = sizeof(DBSTATUS);
  b.obValue = sizeof(DBSTATUS) + sizeof(DBLENGTH);
  b.dwPart = DBPART_VALUE | DBPART_LENGTH | DBPART_STATUS;
  b.dwMemOwner = DBMEMOWNER_CLIENTOWNED;
  b.eParamIO = DBPARAMIO_NOTPARAM;
  b.cbMaxLen = 1 << 20;
  b.wType = DBTYPE_STR;
  if (FAILED(hr = IRowset_QueryInterface(rs, &IID_IAccessor, (void **)&ac))) falla("resultado", hr);
  if (FAILED(hr = IAccessor_CreateAccessor(ac, DBACCESSOR_ROWDATA, 1, &b, 0, &h, NULL))) falla("resultado", hr);
  DBCOUNTITEM n;
  HROW fila, *pf = &fila;
  if (FAILED(hr = IRowset_GetNextRows(rs, DB_NULL_HCHAPTER, 0, 1, &n, &pf)) || n == 0) falla("resultado", hr);
  char *buf = calloc(1, b.obValue + b.cbMaxLen + 1);
  if (FAILED(hr = IRowset_GetData(rs, fila, h, buf))) falla("resultado", hr);
  printf("OK:%s\n", buf + b.obValue);
  return 0;
}
