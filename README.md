# Desafio LDAP

Projeto desenvolvido para leitura de arquivos XML e execução de operações em uma base LDAP.

## O que faz

O programa lê arquivos XML com operações de `add` e `modify`, valida os campos com expressão regular e executa as operações correspondentes no OpenLDAP.

Ele permite criar usuários, criar grupos e alterar a associação de usuários em grupos. Usuários e grupos ficam em containers separados.

## Tecnologias

* Node.js
* OpenLDAP
* Docker
* ldapjs
* xpath
* @xmldom/xmldom
* dotenv

## Pré-requisitos

* Node.js instalado
* Docker instalado e rodando

## Como rodar

### 1. Subir o OpenLDAP via Docker

```bash
docker run --name meu-ldap -p 389:389 -e LDAP_ORGANISATION="Empresa" -e LDAP_DOMAIN="empresa.com" -e LDAP_ADMIN_PASSWORD="admin" -d osixia/openldap
```

### 2. Criar a estrutura base

O arquivo `base.ldif` cria os containers usados no LDAP.

```bash
Get-Content base.ldif | docker exec -i meu-ldap ldapadd -x -D "cn=admin,dc=empresa,dc=com" -w admin
```

No Linux ou Git Bash:

```bash
cat base.ldif | docker exec -i meu-ldap ldapadd -x -D "cn=admin,dc=empresa,dc=com" -w admin
```

### 3. Instalar as dependências

```bash
npm install
```

### 4. Rodar o programa

```bash
node index.js
```

Também é possível informar os arquivos XML diretamente:

```bash
node index.js AddGrupo1.xml AddGrupo2.xml AddGrupo3.xml AddUsuario1.xml ModifyUsuario.xml
```

## Variáveis de ambiente

**ATENÇÃO: O arquivo `.env` está incluído no repositório por ser um projeto de teste.**
Em produção, ele deveria ficar no `.gitignore`.

```env
LDAP_URL=ldap://localhost:389
LDAP_BIND_DN=cn=admin,dc=empresa,dc=com
LDAP_BIND_PASSWORD=admin
LDAP_BASE_DN=dc=empresa,dc=com
```

## Estrutura LDAP

* `ou=People` - container de usuários
* `ou=Groups` - container de grupos

## Classes usadas

* Usuários: `inetOrgPerson`
* Grupos: `groupOfNames`

## Validações

* Nome e login: apenas texto válido
* Telefone: apenas números
* Caracteres como parênteses, espaços e traços do telefone são removidos antes de salvar
