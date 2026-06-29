require("dotenv").config();

const fs = require("fs");
const path = require("path");
const ldap = require("ldapjs");
const xpath = require("xpath");
const { DOMParser } = require("@xmldom/xmldom");

// configurações do openldap (.env)
const LDAP_URL = process.env.LDAP_URL;
const DN_ADMIN = process.env.LDAP_BIND_DN;
const SENHA_ADMIN = process.env.LDAP_BIND_PASSWORD;
const BASE_DN = process.env.LDAP_BASE_DN;

// containers distintos pra usuarios e grupos
const DN_USUARIOS = `ou=usuarios,${BASE_DN}`;
const DN_GRUPOS = `ou=grupos,${BASE_DN}`;

const conexao = ldap.createClient({ url: LDAP_URL });

// expressões regulares pra validação dos campos
const regexTexto = /^[A-Za-zÀ-ÿ0-9\s]+$/;
const regexLogin = /^[A-Za-zÀ-ÿ0-9._-]+$/;
const regexTelefone = /^[0-9]+$/;

// valida campos de nome e login - só aceita texto
function validarTexto(valor, campo) {
    if (!valor || !regexTexto.test(valor)) {
        throw new Error(`${campo} inválido, use apenas texto`);
    }
}

function validarLogin(valor) {
    if (!valor || !regexLogin.test(valor)) {
        throw new Error(`login inválido, use apenas texto`);
    }
}

// valida telefone - só aceita números, remove caracteres especiais antes
function validarTelefone(valor) {
    const soNumeros = valor.replace(/\D/g, "");
    if (!soNumeros || !regexTelefone.test(soNumeros)) {
        throw new Error(`telefone inválido, use apenas números`);
    }
    return soNumeros;
}

// pega o valor de um nó específico do xml usando xpath
function getValor(doc, query) {
    const no = xpath.select1(query, doc);
    return no ? no.textContent.trim() : "";
}

// pega todos os valores de um atributo pelo nome
function getAtributo(doc, nomeAtributo) {
    const nos = xpath.select(
        `//*[local-name()='add-attr' and @attr-name='${nomeAtributo}']/*[local-name()='value']`,
        doc
    );
    return nos.map(n => n.textContent.trim()).filter(Boolean);
}

// pega os valores a remover do modify
function getValoresRemover(doc, atributo) {
    const nos = xpath.select(
        `//*[local-name()='modify-attr' and @attr-name='${atributo}']/*[local-name()='remove-value']/*[local-name()='value']`,
        doc
    );
    return nos.map(n => n.textContent.trim()).filter(Boolean);
}

// pega os valores a adicionar do modify
function getValoresAdicionar(doc, atributo) {
    const nos = xpath.select(
        `//*[local-name()='modify-attr' and @attr-name='${atributo}']/*[local-name()='add-value']/*[local-name()='value']`,
        doc
    );
    return nos.map(n => n.textContent.trim()).filter(Boolean);
}

// conecta no openldap
function conectar() {
    return new Promise((resolve, reject) => {
        conexao.bind(DN_ADMIN, SENHA_ADMIN, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// executa o add no ldap
function ldapAdd(dn, entrada) {
    return new Promise((resolve, reject) => {
        conexao.add(dn, entrada, (err) => {
            if (err && err.name === "EntryAlreadyExistsError") {
                console.log(`já existe: ${dn}`);
                return resolve();
            }
            if (err) return reject(err);
            console.log(`criado: ${dn}`);
            resolve();
        });
    });
}

// executa o modify no ldap
function ldapModify(dn, alteracao) {
    return new Promise((resolve, reject) => {
        conexao.modify(dn, alteracao, (err) => {
            if (err) return reject(err);
            console.log(`modificado: ${dn}`);
            resolve();
        });
    });
}

// adiciona um grupo no container ou=grupos
// usa objectClass groupOfNames - nativo do openldap
async function adicionarGrupo(doc) {
    const identificador = getValor(
        doc,
        "//*[local-name()='add-attr' and @attr-name='Identificador']/*[local-name()='value']"
    );
    const descricao = getValor(
        doc,
        "//*[local-name()='add-attr' and @attr-name='Descricao']/*[local-name()='value']"
    );

    validarTexto(identificador, "identificador do grupo");

    const dn = `cn=${identificador},${DN_GRUPOS}`;

    // atributos nativos do openldap pra grupos
    await ldapAdd(dn, {
        objectClass: ["top", "groupOfNames"],
        cn: identificador,
        description: descricao || identificador,
        member: DN_ADMIN
    });
}

// adiciona um usuario no container ou=usuarios
// usa objectClass inetOrgPerson - nativo do openldap
async function adicionarUsuario(doc) {
    const nome = getValor(
        doc,
        "//*[local-name()='add-attr' and @attr-name='Nome Completo']/*[local-name()='value']"
    );
    const loginOriginal = getValor(
        doc,
        "//*[local-name()='add-attr' and @attr-name='Login']/*[local-name()='value']"
    );
    const telefoneOriginal = getValor(
        doc,
        "//*[local-name()='add-attr' and @attr-name='Telefone']/*[local-name()='value']"
    );
    const grupos = getAtributo(doc, "Grupo");

    // validações antes de qualquer operação no ldap
    validarTexto(nome, "nome completo");
    validarLogin(loginOriginal);
    const telefone = validarTelefone(telefoneOriginal);

    const login = loginOriginal.toLowerCase();
    const dn = `cn=${login},${DN_USUARIOS}`;

    // atributos nativos do openldap pra usuarios
    await ldapAdd(dn, {
        objectClass: ["top", "inetOrgPerson"],
        cn: nome,
        sn: nome.split(" ").pop() || nome,
        uid: login,
        telephoneNumber: telefone
    });

    // adiciona o usuario nos grupos via member no grupo
    for (const grupo of grupos) {
        validarTexto(grupo, "grupo");
        const dnGrupo = `cn=${grupo},${DN_GRUPOS}`;
        const alteracao = new ldap.Change({
            operation: "add",
            modification: new ldap.Attribute({
                type: "member",
                values: [dn]
            })
        });
        try {
            await ldapModify(dnGrupo, alteracao);
        } catch (err) {
            if (err.name === "TypeOrValueExistsError") {
                console.log(`usuário já está no grupo ${grupo}`);
            } else {
                throw err;
            }
        }
    }
}

// modifica os grupos de um usuario existente
// suporta remover e adicionar grupos
async function modificarUsuario(doc) {
    const loginOriginal = getValor(doc, "//*[local-name()='association']");
    validarLogin(loginOriginal);

    const login = loginOriginal.toLowerCase();
    const dn = `cn=${login},${DN_USUARIOS}`;

    const gruposRemover = getValoresRemover(doc, "Grupo");
    const gruposAdicionar = getValoresAdicionar(doc, "Grupo");

    // remove dos grupos
    for (const grupo of gruposRemover) {
        const dnGrupo = `cn=${grupo},${DN_GRUPOS}`;
        const alteracao = new ldap.Change({
            operation: "delete",
            modification: new ldap.Attribute({
                type: "member",
                values: [dn]
            })
        });
        try {
            await ldapModify(dnGrupo, alteracao);
        } catch (err) {
            if (err.name === "NoSuchAttributeError" || err.name === "NoSuchObjectError") {
                console.log(`usuário não estava no grupo ${grupo}`);
            } else {
                throw err;
            }
        }
    }

    // adiciona nos novos grupos
    for (const grupo of gruposAdicionar) {
        const dnGrupo = `cn=${grupo},${DN_GRUPOS}`;
        const alteracao = new ldap.Change({
            operation: "add",
            modification: new ldap.Attribute({
                type: "member",
                values: [dn]
            })
        });
        try {
            await ldapModify(dnGrupo, alteracao);
        } catch (err) {
            if (err.name === "TypeOrValueExistsError") {
                console.log(`usuário já está no grupo ${grupo}`);
            } else {
                throw err;
            }
        }
    }
}

// lê o xml, identifica operação e classe e chama a função certa
async function processarArquivo(caminhoArquivo) {
    const xml = fs.readFileSync(caminhoArquivo, "utf8");
    const doc = new DOMParser().parseFromString(xml, "text/xml");

    const raiz = doc.documentElement;
    const operacao = raiz.nodeName;
    const classe = raiz.getAttribute("class-name");

    console.log(`\nprocessando: ${caminhoArquivo}`);

    if (operacao === "add" && classe === "Grupo") {
        await adicionarGrupo(doc);
        return;
    }
    if (operacao === "add" && classe === "Usuario") {
        await adicionarUsuario(doc);
        return;
    }
    if (operacao === "modify" && classe === "Usuario") {
        await modificarUsuario(doc);
        return;
    }

    throw new Error(`operação não suportada: ${operacao} ${classe}`);
}

// função principal
async function main() {
    try {
        await conectar();
        console.log("conectado ao openldap!");

        const arquivos = process.argv.slice(2).length > 0
            ? process.argv.slice(2)
            : fs.readdirSync(process.cwd())
                .filter(f => f.toLowerCase().endsWith(".xml"))
                .map(f => path.join(process.cwd(), f));

        if (arquivos.length === 0) {
            console.log("nenhum arquivo xml encontrado");
            return;
        }

        for (const arquivo of arquivos) {
            await processarArquivo(arquivo);
        }

        console.log("\nprocessamento finalizado!");
    } catch (err) {
        console.error("\nerro:", err.message);
    } finally {
        conexao.unbind();
    }
}

main();